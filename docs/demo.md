# Demo recording plan

About 90 seconds, terminal only, one take per shot. Nothing here has been recorded yet.

## Before recording

- Run it when the Mac is otherwise quiet: the local model holds about 12 GB.
- Use a new throwaway folder. No private repository, shell history, keys or `.env` with real values on screen.
- Turn on Do Not Disturb, close other windows, use a large font (18 pt or more) and a clean prompt.
- Do one full practice run first. The model may take a different route each time.

Make the demo folder from a bench task qn has passed (3 of 3 runs):

```bash
mkdir ~/qn-demo && cd ~/qn-demo && zsh -c "$(python3 -I -c 'import json,sys; print(json.load(open(sys.argv[1]))["setup"])' ~/projects/qn/bench/tasks/shop-pagination.json)"
```

## Shots

| # | Do | Show | About |
| --- | --- | --- | --- |
| 1 | `qn doctor` | a local model and no cloud provider | 8 s |
| 2 | `qn` | the banner, with the model name | 5 s |
| 3 | Paste the prompt from `shop-pagination.json` | it searches, reads, thinks | 25 s |
| 4 | Answer the permission prompt for the edit | it asks before changing anything | 10 s |
| 5 | Let it run the tests | they pass | 15 s |
| 6 | `/undo` | the files go back | 8 s |
| 7 | Ask it to `cat .env` (make one with a fake value) | blocked by the rules | 10 s |
| 8 | Quit, then `lsof -i :8791` | no output: nothing left running | 8 s |

## Editing

- Cut or speed up waiting, and put the speed on screen ("4x") wherever you do. Show the real total time at the end.
- Keep a failed tool call if one happens and qn recovers. Do not stitch two runs into one.
- Caption each shot in a few plain words. Do not claim anything the README lists as untested.

`/green` can be a second clip once it has been tried with the real model.
