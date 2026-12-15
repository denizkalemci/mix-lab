# Mix Lab

A web app for building drum & bass mixes ahead of time: load songs onto decks, draw volume, EQ, filter, echo and reverb automation, build loop ladders (4 → 2 → 1 → ½), and export the result as one MP3.

Live at **https://denizkalemci.github.io/mix-lab/**

## What it does today (Phase 1)

- Song library stored on your device (IndexedDB): BPM, beat grid, Camelot key and loudness (LUFS) are worked out once per song.
- Two-deck transition editor with unlimited transition length, hard cuts, presets and loop ladders.
- Key lock (tempo change without pitch change), mix BPM and loudness balancing.
- Autosave with earlier versions to restore.
- Spotify playlist importer: lists the tracks of your own playlists with Beatport, Bandcamp and SoundCloud links, and ticks the ones already in your library.
- Offline MP3 export.

No audio is ever uploaded. Nothing is pulled from Spotify except playlist and track names.

## Spotify setup (one time)

1. Go to https://developer.spotify.com/dashboard and sign in with your Spotify account.
2. Click **Create app**. Any name and description work. Under **Redirect URIs** add exactly `https://denizkalemci.github.io/mix-lab/` and tick **Web API**.
3. Save, open the app's **Settings**, and copy the **Client ID**.
4. In Mix Lab, paste the Client ID under *Spotify playlists* and press **Connect Spotify**.

Spotify's development mode only returns the tracks of playlists you created yourself, and requires a Premium account.

## Files

- `index.html`: layout and styles
- `js/app.js`: app logic and audio engine (Web Audio API)
- `js/worker.js`: analysis in the background (BPM, key, loudness, waveform, key-lock time stretching)
- `sw.js`, `manifest.webmanifest`, `icons/`: install to home screen and offline use

MP3 encoding uses [lamejs](https://github.com/zhuker/lamejs) (LGPL-3.0), loaded from jsDelivr.
