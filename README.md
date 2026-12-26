# VANTA Music

VANTA is an installable music player for Android and iPhone browsers. It includes six original instrumental demos and supports ad-free offline listening for imported audio and downloaded demo tracks.

## Open VANTA

[Launch the web app](https://swag2903.github.io/vanta-music/) or use **Code → Download ZIP** to download the source.

## Run locally

Extract the archive and run the following command from the folder containing this README.

```sh
python3 -m http.server 8000
```

Open [http://localhost:8000](http://localhost:8000). Use the page once online before testing the offline app. Select **Import music** to add an audio file. Include a matching `.lrc` file in the same import, or choose **Add lyrics** from a track's menu. Go to **Offline → Auto-save new releases** to download future additions to the VANTA catalog while the app is open and online. The audio and lyric files stay in this browser's storage. Use the same browser profile to access your library after a reload.

## Publish to GitHub Pages

Commit the contents of this folder at the root of a public repository. In **Settings → Pages**, choose **Deploy from a branch**, select **main** and **/(root)**, and save. Once GitHub publishes the Pages URL, open it in Chrome on Android or Safari on iPhone to add VANTA to the home screen.

## Podcasts

Open **Library → Podcasts → Import episodes** and select audio files. They are stored locally for offline listening. VANTA remembers your listening position, and **Now playing** has a speed control and skip buttons. VANTA inserts no ads. Any ads already recorded into an episode stay in the audio.

## Free Music

The **Free Music** section contains full public-domain recordings. VANTA serves them directly, and **Save offline** stores them in your browser. The tracks were re-encoded as MP3 for smaller downloads and use VANTA's own artwork.

| Track | Artist | License source |
| --- | --- | --- |
| Bollywood Groove | Kevin MacLeod | [FreePD recording mirrored by Uncommon Ear](https://uncommonear.com/t/fp-84484067f2/bollywood-groove-by-kevin-macleod) |
| Lovebug | Zane Little | [Free Music Archive](https://freemusicarchive.org/music/zane-little/-2/lovebug/) |
| Got a Feeling | Zane Little | [Free Music Archive](https://freemusicarchive.org/music/zane-little/-2/got-a-feeling/) |

The recordings are released under [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/). VANTA's copies came from the [SoundSafari CC0 archive](https://github.com/SoundSafari/CC0-1.0-Music) and were checked against the track-specific credits above.

## Playback controls

Open a track menu to add it to the end of your queue or choose **Play next**. The **Up Next** tab lets you remove individual tracks or clear the manually added queue. Tap the clock in the player or **Now playing** to stop playback after 5, 15, 30, 45, or 60 minutes, or at the end of the track. Open **Lyrics** for line-by-line LRC timing. Tap a lyric line to seek to its timestamp.

## Privacy

The app has no account form, analytics SDK, or ads. Imported audio, lyric files, playlists, and likes stay in this browser's storage. The public site requests its own app files and catalog. VANTA uses a Content Security Policy to restrict scripts, styles, media, and app requests to the sources it needs. GitHub Pages hosts the site and handles ordinary web requests.

## Commercial catalog and lyrics

This build ships with original demos and a selected public-domain collection. The commercial catalog and automatic lyrics require separately authorized provider access.

| Feature | Candidate | Production prerequisites |
| --- | --- | --- |
| Bollywood and English releases | [MassiveMusic](https://docs.massivemusic.com/docs/building-a-streaming-service) | Confirm India coverage, Bollywood labels such as T-Series, Saregama, Zee Music and Tips, English major and independent catalogs, release availability and timing, ad-free on-demand streaming and offline rights. Request pricing, sandbox access, and supported web and mobile platforms. |
| Offline catalog playback | [MassiveMusic offline playback](https://docs.massivemusic.com/reference/stream-to-subscriber-offline-hls) | Confirm that the target browsers and devices are supported, or agree on a native SDK. Confirm offline rights, device registration, expiry and playback reporting requirements. |
| Automatic synced lyrics | [Musixmatch track subtitles](https://www.postman.com/musixmatch-dev/musixmatch-apis/request/j136ay9/track-subtitle-get) | Obtain partner access for the intended territories, match the exact recording by ISRC, and confirm attribution, display, and any offline lyric-storage permissions. |

GitHub Pages hosts the static frontend. A licensed service needs a separate authenticated backend for provider credentials and entitlements. Keep credentials in the backend secret store. Use the provider's authorized player and offline mechanism for its catalog. Publish only application code and assets cleared for distribution.
