//! qn-history: find past commits about a topic, so an agent can see how similar changes were made.
//!
//!   qn-history "plain text escaping discord" [--since "6 months ago"] [-n 10] [--repo PATH]
//!
//! Reads `git log` (subject, body and the paths each commit touched) and ranks commits with BM25,
//! the standard keyword-search score: words that are rare in the history count more, and a commit
//! is not favoured just for being long. Identifiers are split (pingText -> ping text, my_file ->
//! my file) so code words match prose. No index, no network, no keys: one pass over git log.

use std::collections::HashMap;
use std::process::{Command, ExitCode};

struct Commit {
    hash: String,
    date: String,
    subject: String,
    files: Vec<String>,
    terms: Vec<String>,
}

/// Lowercase words from text, with camelCase, snake_case, paths and punctuation split apart.
fn tokens(text: &str) -> Vec<String> {
    let mut out = Vec::new();
    let mut word = String::new();
    let mut prev_lower = false;
    let flush = |w: &mut String, out: &mut Vec<String>| {
        if w.len() > 1 {
            out.push(std::mem::take(w));
        } else {
            w.clear();
        }
    };
    for ch in text.chars() {
        if ch.is_alphanumeric() {
            if ch.is_uppercase() && prev_lower {
                flush(&mut word, &mut out);
            }
            prev_lower = ch.is_lowercase() || ch.is_ascii_digit();
            word.extend(ch.to_lowercase());
        } else {
            prev_lower = false;
            flush(&mut word, &mut out);
        }
    }
    flush(&mut word, &mut out);
    out
}

/// Parses `git log --format=%x1e%H%x1f%ad%x1f%s%x1f%b%x1f --name-only` output.
fn parse_log(raw: &str) -> Vec<Commit> {
    raw.split('\x1e')
        .filter(|r| !r.trim().is_empty())
        .filter_map(|rec| {
            let mut f = rec.splitn(5, '\x1f');
            let hash = f.next()?.trim().to_string();
            let date = f.next()?.to_string();
            let subject = f.next()?.to_string();
            let body = f.next().unwrap_or("").to_string();
            let files: Vec<String> = f.next().unwrap_or("").lines().map(str::trim).filter(|l| !l.is_empty()).map(String::from).collect();
            // The subject counts twice: it is the commit's own summary.
            let text = format!("{subject} {subject} {body} {}", files.join(" "));
            Some(Commit { hash, date, subject, files, terms: tokens(&text) })
        })
        .collect()
}

/// BM25 scores (k1 = 1.2, b = 0.75) of each commit for the query terms.
fn rank(commits: &[Commit], query: &[String]) -> Vec<(usize, f64)> {
    let n = commits.len() as f64;
    if n == 0.0 {
        return Vec::new();
    }
    let avg = commits.iter().map(|c| c.terms.len()).sum::<usize>() as f64 / n;
    let mut df: HashMap<&str, f64> = HashMap::new();
    for c in commits {
        let mut seen: Vec<&str> = c.terms.iter().map(String::as_str).collect();
        seen.sort_unstable();
        seen.dedup();
        for t in seen {
            *df.entry(t).or_default() += 1.0;
        }
    }
    let mut scored: Vec<(usize, f64)> = commits
        .iter()
        .enumerate()
        .map(|(i, c)| {
            let len = c.terms.len() as f64;
            let score = query
                .iter()
                .map(|q| {
                    let tf = c.terms.iter().filter(|t| *t == q).count() as f64;
                    if tf == 0.0 {
                        return 0.0;
                    }
                    let d = df.get(q.as_str()).copied().unwrap_or(0.0);
                    let idf = ((n - d + 0.5) / (d + 0.5) + 1.0).ln();
                    idf * tf * 2.2 / (tf + 1.2 * (0.25 + 0.75 * len / avg.max(1.0)))
                })
                .sum::<f64>();
            (i, score)
        })
        .filter(|(_, s)| *s > 0.0)
        .collect();
    scored.sort_by(|a, b| b.1.total_cmp(&a.1));
    scored
}

fn usage() -> ExitCode {
    eprintln!("usage: qn-history <query words> [--since \"1 year ago\"] [-n 10] [--repo PATH]");
    ExitCode::from(2)
}

fn main() -> ExitCode {
    let mut args = std::env::args().skip(1);
    let (mut query, mut since, mut n, mut repo) = (Vec::new(), "2 years ago".to_string(), 10usize, ".".to_string());
    while let Some(a) = args.next() {
        match a.as_str() {
            "--since" => since = args.next().unwrap_or(since),
            "-n" => n = args.next().and_then(|v| v.parse().ok()).unwrap_or(n).clamp(1, 50),
            "--repo" => repo = args.next().unwrap_or(repo),
            "-h" | "--help" => return usage(),
            _ => query.push(a),
        }
    }
    let q = tokens(&query.join(" "));
    if q.is_empty() {
        return usage();
    }
    let out = Command::new("git")
        .args(["-C", &repo, "log", "--no-merges", "--date=short", &format!("--since={since}")])
        .args(["--format=%x1e%H%x1f%ad%x1f%s%x1f%b%x1f", "--name-only"])
        .output();
    let out = match out {
        Ok(o) if o.status.success() => o,
        Ok(o) => {
            eprintln!("qn-history: {}", String::from_utf8_lossy(&o.stderr).trim());
            return ExitCode::FAILURE;
        }
        Err(e) => {
            eprintln!("qn-history: cannot run git: {e}");
            return ExitCode::FAILURE;
        }
    };
    let commits = parse_log(&String::from_utf8_lossy(&out.stdout));
    let hits = rank(&commits, &q);
    if hits.is_empty() {
        println!("No commits match since {since} ({} searched).", commits.len());
        return ExitCode::SUCCESS;
    }
    println!("{} of {} commits since {since} match; best first. Show one with: git show <hash>", hits.len().min(n), commits.len());
    for (i, _) in hits.into_iter().take(n) {
        let c = &commits[i];
        let files: Vec<&str> = c.files.iter().take(4).map(String::as_str).collect();
        let more = if c.files.len() > 4 { format!(" +{}", c.files.len() - 4) } else { String::new() };
        println!("{} {} {}\n    {}{more}", &c.hash[..c.hash.len().min(10)], c.date, c.subject, files.join(" "));
    }
    ExitCode::SUCCESS
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn splits_code_words() {
        assert_eq!(tokens("pingText my_file_v2 src/lib/discord.ts"), ["ping", "text", "my", "file", "v2", "src", "lib", "discord", "ts"]);
        assert_eq!(tokens("HTTPServer a"), ["httpserver"]);
    }

    #[test]
    fn parses_and_ranks() {
        let raw = "\x1eaaa\x1f2026-12-01\x1ffix(discord): escape plain text\x1f\x1f\nsrc/lib/discord.ts\n\
                   \x1ebbb\x1f2026-12-02\x1ffeat(slack): home tab\x1fplan name\x1f\nsrc/lib/slack-bot.ts\n\
                   \x1eccc\x1f2026-12-03\x1fchore: bump deps\x1f\x1f\npackage.json\n";
        let commits = parse_log(raw);
        assert_eq!(commits.len(), 3);
        assert_eq!(commits[0].files, ["src/lib/discord.ts"]);
        let hits = rank(&commits, &tokens("discord plain escaping"));
        assert_eq!(commits[hits[0].0].hash, "aaa");
        assert_eq!(hits.len(), 1);
        assert!(rank(&commits, &tokens("nothing here")).is_empty());
    }
}
