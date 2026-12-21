---
name: video-editing
description: Edit, analyse and remake short videos and reels with ffmpeg, ffprobe and yt-dlp - cuts, speed ramps, zooms, captions, transitions, colour grades, beat-synced edits, aspect changes and audio work. Use when the user asks to edit a video, make a reel, copy the style of a reference video, or analyse a clip's shots, timing or audio.
---

# Video editing

Tools on this Mac: `ffmpeg`, `ffprobe`, `yt-dlp` (Homebrew). Work in a new folder per job; never overwrite the user's originals. Write each edit as a script (`edit.sh`) so it can be re-run and tweaked.

## 1. Analyse a reference (do this before copying a style)

```bash
ffprobe -v error -show_entries format=duration:stream=codec_type,width,height,r_frame_rate -of json ref.mp4
# Shot changes (cut times): lower 0.3 for more cuts
ffmpeg -i ref.mp4 -vf "select='gt(scene,0.3)',showinfo" -an -f null - 2>&1 | grep -o 'pts_time:[0-9.]*'
# One frame per shot / per second, to look at composition and text
ffmpeg -i ref.mp4 -vf "fps=1,scale=480:-1" frames/%03d.jpg
# Loudness over time (where the drops and beats are)
ffmpeg -i ref.mp4 -af "astats=metadata=1:reset=1,ametadata=print:key=lavfi.astats.Overall.RMS_level" -f null - 2>&1 | grep RMS_level
```

Write a shot list: start, end, length, what is on screen, motion (zoom, pan, shake), text on screen, transition. Average shot length sets the pace.

The local model reads text only: it cannot see frames. Describe frames from the user's notes, captions or OCR, or ask the user what each shot shows.

## 2. Common edits

```bash
# Trim without re-encoding (fast, cuts on keyframes)
ffmpeg -ss 00:00:03 -to 00:00:08 -i in.mp4 -c copy cut.mp4
# Vertical 9:16 for reels, centre crop, 1080x1920
ffmpeg -i in.mp4 -vf "crop=ih*9/16:ih,scale=1080:1920" -c:a copy vertical.mp4
# Speed ramp: 2x video and audio
ffmpeg -i in.mp4 -filter_complex "[0:v]setpts=0.5*PTS[v];[0:a]atempo=2.0[a]" -map "[v]" -map "[a]" fast.mp4
# Slow punch-in zoom over the clip
ffmpeg -i in.mp4 -vf "zoompan=z='min(zoom+0.0015,1.3)':d=1:x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':s=1080x1920:fps=30" zoom.mp4
# Crossfade two clips (0.4 s), offset = length of first clip minus 0.4
ffmpeg -i a.mp4 -i b.mp4 -filter_complex "xfade=transition=fade:duration=0.4:offset=4.6;acrossfade=d=0.4" out.mp4
# Burn in captions from an .srt (style for reels: big, bold, centred low)
ffmpeg -i in.mp4 -vf "subtitles=caps.srt:force_style='FontName=Helvetica Neue,Bold=1,FontSize=16,Alignment=2,MarginV=80,Outline=2'" captioned.mp4
# Cinematic look: contrast, saturation, slight teal/orange, vignette, 2.39:1 bars
ffmpeg -i in.mp4 -vf "eq=contrast=1.12:saturation=1.15,colorbalance=rs=0.04:bs=-0.04:rh=-0.03:bh=0.04,vignette=PI/5,pad=iw:iw/2.39:(ow-iw)/2:(oh-ih)/2" graded.mp4
# Replace audio with a track, fade out at the end, stop at the shorter
ffmpeg -i video.mp4 -i music.mp3 -map 0:v -map 1:a -c:v copy -af "afade=t=out:st=13:d=2" -shortest out.mp4
# Join clips listed in list.txt (file 'a.mp4' per line, same codec and size)
ffmpeg -f concat -safe 0 -i list.txt -c copy joined.mp4
# Export for Instagram/YouTube Shorts
ffmpeg -i in.mp4 -c:v libx264 -preset slow -crf 18 -pix_fmt yuv420p -c:a aac -b:a 192k -movflags +faststart final.mp4
```

Beat-synced cuts: get beat times from the loudness peaks (step 1) or from the user, then cut each shot to start on a beat.

## 3. Downloading a reference

`yt-dlp -f "bv*+ba/b" -o ref.%(ext)s <url>` only for videos the user has the right to use (their own, or for private reference). Never re-upload someone else's video or music.

## 4. Music

There is no song-recognition service configured (those need accounts). To find a song: read the reference's caption, description or audio label (`yt-dlp --dump-json <url>` shows title, description and sometimes the track), or ask the user. For posting on Instagram or YouTube, the user should add licensed music in the app itself.

## 5. Viral reel patterns

Hook in the first 1-2 seconds (movement, a bold caption, a question); cuts every 0.5-2 s; captions on screen for silent viewing; one idea per reel; loop the last frame into the first; 7-15 s for reach. Check the final file plays and its length with ffprobe before calling it done.
