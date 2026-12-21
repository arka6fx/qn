"""Scraping MCP server for qn, built on Crawl4AI (Apache-2.0). No keys, no cloud.

Tools
  scrape(url)                       one page as clean Markdown, JavaScript rendered
  crawl(url, max_depth, max_pages)  follow links on the same site, Markdown for each page

It drives your installed Google Chrome headless, in a temporary profile: no window, none of your
sign-ins. Run with the qn tools environment:  tools-venv/bin/python scrape_mcp.py
Respect each site's terms and robots rules; scrape only what you are allowed to.
"""

import os

from mcp.server.mcpserver import MCPServer

MAX_CHARS = int(os.environ.get("QN_SCRAPE_MAX_CHARS", "30000"))
mcp = MCPServer("scrape", instructions="Scrape web pages to Markdown (JavaScript rendered) and crawl sites. Use for pages fetch tools cannot read.")


def _browser():
    from crawl4ai import BrowserConfig

    return BrowserConfig(browser_type="chromium", chrome_channel="chrome", headless=True, verbose=False, text_mode=False)


def _clip(text: str, limit: int) -> str:
    return text if len(text) <= limit else text[:limit] + f"\n\n[... cut at {limit} of {len(text)} characters]"


def _markdown(result) -> str:
    md = getattr(result, "markdown", "") or ""
    return str(getattr(md, "raw_markdown", md) or "")


@mcp.tool()
async def scrape(url: str, css_selector: str = "", wait_for: str = "") -> str:
    """Read one web page as clean Markdown, after its JavaScript runs.

    url: the page (http or https).
    css_selector: optional, keep only this part of the page (e.g. "main", "article", "#content").
    wait_for: optional CSS selector to wait for before reading (for slow, script-built pages).
    """
    from crawl4ai import AsyncWebCrawler, CacheMode, CrawlerRunConfig

    cfg = CrawlerRunConfig(cache_mode=CacheMode.BYPASS, css_selector=css_selector or None,
                           wait_for=f"css:{wait_for}" if wait_for else None, page_timeout=45000, verbose=False)
    async with AsyncWebCrawler(config=_browser()) as crawler:
        r = await crawler.arun(url=url, config=cfg)
    if not r.success:
        return f"Could not read {url}: {r.error_message}"
    return f"# {url}\n\n" + _clip(_markdown(r), MAX_CHARS)


@mcp.tool()
async def crawl(url: str, max_depth: int = 1, max_pages: int = 10, same_site: bool = True) -> str:
    """Crawl a site from a start page, following links breadth first, and return each page as Markdown.

    max_depth: link levels beyond the start page (1-3). max_pages: total pages (1-50).
    same_site: stay on the start page's domain.
    """
    from crawl4ai import AsyncWebCrawler, CacheMode, CrawlerRunConfig
    from crawl4ai.deep_crawling import BFSDeepCrawlStrategy

    max_depth, max_pages = max(0, min(max_depth, 3)), max(1, min(max_pages, 50))
    cfg = CrawlerRunConfig(cache_mode=CacheMode.BYPASS, page_timeout=45000, verbose=False,
                           deep_crawl_strategy=BFSDeepCrawlStrategy(max_depth=max_depth, max_pages=max_pages,
                                                                    include_external=not same_site))
    async with AsyncWebCrawler(config=_browser()) as crawler:
        results = await crawler.arun(url=url, config=cfg)
    results = results if isinstance(results, list) else [results]
    per_page = max(2000, MAX_CHARS // max(1, len(results)))
    parts = [f"Crawled {len(results)} page(s) from {url}."]
    for r in results:
        if r.success:
            parts.append(f"\n---\n# {r.url}\n\n" + _clip(_markdown(r), per_page))
        else:
            parts.append(f"\n---\n# {r.url}\n\nCould not read: {r.error_message}")
    return _clip("".join(parts), MAX_CHARS * 2)


if __name__ == "__main__":
    mcp.run()
