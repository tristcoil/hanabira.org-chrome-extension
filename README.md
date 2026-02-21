# Hanabira – Chrome Extension for Japanese & Korean Immersion

A Chrome extension for **Japanese and Korean immersion** on YouTube and Netflix. It provides dual subtitles, a built-in dictionary, sentence mining, word-by-word translations, and the ability to save videos with subtitles to your [Hanabira.org](https://hanabira.org) library.

![Hanabira Chrome Extension](img/chrome_extension.png)

![Netflix Immersion – dual subtitles with furigana](img/netflix_immersion.png)

## Key Features

### Immersion on YouTube & Netflix
- **Dual subtitles** — display Japanese/Korean subtitles alongside English translations at the same time
- **Built-in dictionary** — hover over words in subtitles to see definitions, readings, and grammar breakdowns
- **Sentence mining** — click any subtitle line to save it as a flashcard with context, translation, and audio
- **Word-by-word translations** — detailed morphological parsing powered by Ichiran and dictionary lookups

### Save to Hanabira Library
- **One-click save** — save the current YouTube video (with its subtitles) to your Hanabira library directly from the browser toolbar
- **Auto-detects video info** — automatically grabs the video title, channel name, and thumbnail
- **Language selector** — tag videos as Japanese (JP) or Korean (KO)
- **Category tags** — organize videos with tags like podcast, music, education, tech, lifestyle, or news

### General
- **Confirmation toast** — shows a small notification right on the page after saving
- **Secure login** — authenticates through your existing Hanabira account

## How to Install

> **⚠️ Early Alpha — Not Yet on the Chrome Web Store**
>
> This extension is **not published on the Chrome Web Store**. It is provided as-is for early testers and contributors only.
>
> Installing Chrome extensions from outside the official store carries inherent security risks — you are loading code that has not been reviewed by Google's extension review process. **Only install this if you trust the source and understand the implications.** We recommend reviewing the code in this repository before loading it into your browser.
>
> This is an early alpha version. Expect rough edges, missing features, and breaking changes.

Since the extension is not on the Chrome Web Store, you need to load it manually using Chrome's Developer Mode. This takes about 30 seconds.

### Step 1 — Download the extension

Clone or download this repository to your computer:

```
git clone https://github.com/tristcoil/hanabira.org-chrome-extension.git
```

The extension files are in the `chrome-extension-hanabira-library` folder.

### Step 2 — Open the Chrome Extensions page

Type the following into your Chrome address bar and press Enter:

```
chrome://extensions/
```

### Step 3 — Enable Developer Mode

In the top-right corner of the Extensions page, toggle **Developer mode** to ON.

### Step 4 — Load the extension

1. Click the **Load unpacked** button that appears
2. Navigate to and select the `chrome-extension-hanabira-library` folder
3. The extension icon should now appear in your browser toolbar

> **Tip:** If you don't see the icon, click the puzzle piece icon (🧩) in the toolbar and pin Hanabira.

### Step 5 — Log in to Hanabira

1. Click the Hanabira extension icon in your toolbar
2. Click **Login with Hanabira**
3. A new tab will open — log in with your Hanabira account
4. Click **Connect Extension** on the page
5. The tab closes automatically and you're all set

## How to Use

1. Go to any YouTube video
2. Click the Hanabira extension icon in your toolbar
3. Pick a language (Japanese or Korean) and optionally add category tags
4. Click **Save to My Library**
5. The video will appear on your [My Podcasts](https://hanabira.org/my-podcasts) page on Hanabira

## Updating the Extension

When a new version is available:

1. Pull or download the latest code
2. Go to `chrome://extensions/`
3. Click the **reload** icon (🔄) on the Hanabira extension card

## Troubleshooting

| Problem | Solution |
|---|---|
| Extension icon not visible | Click the puzzle piece icon (🧩) in the toolbar and pin Hanabira |
| "Not logged in" message | Click **Login with Hanabira** and complete the login flow |
| Save button does nothing | Make sure you are on a YouTube video page (not the homepage or search results) |
| Extension stopped working after Chrome update | Go to `chrome://extensions/` and reload the extension |

## Feedback & Issues

This is an early alpha — your feedback is valuable! If you run into problems or have suggestions, please open an issue on the [GitHub repository](https://github.com/tristcoil/zen-lingo-website/issues).
