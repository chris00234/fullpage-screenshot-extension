# Full Page Screenshot Chrome Extension

A Chrome extension that captures full-page screenshots including both vertical and horizontal scrollable content.

## Features

- Captures entire webpage including content outside viewport
- Handles both vertical and horizontal scrolling
- Automatically stitches multiple screenshots into one complete image
- Options to download automatically or open in new tab
- Hides scrollbars during capture for clean screenshots
- Works with dynamic content and various page layouts

## Installation

1. Open Chrome and navigate to `chrome://extensions/`
2. Enable "Developer mode" in the top right corner
3. Click "Load unpacked"
4. Select the `fullpage-screenshot-extension` folder
5. The extension icon will appear in your Chrome toolbar

## Generating Icons

1. Open `icons/generate-icons.html` in a browser
2. Right-click each canvas and save as:
   - `icon16.png` (16x16)
   - `icon48.png` (48x48)  
   - `icon128.png` (128x128)
3. Save all icons in the `icons` folder

## Usage

1. Navigate to any webpage you want to capture
2. Click the extension icon in the toolbar
3. Click "Capture Full Page" button
4. The extension will:
   - Scroll through the entire page
   - Capture screenshots of each viewport
   - Stitch them together into a complete image
   - Download or display based on your preferences

## Options

- **Download automatically**: Saves the screenshot to your Downloads folder
- **Open in new tab**: Opens the captured image in a new browser tab

## How It Works

1. **Content Script** (`content.js`): 
   - Measures total page dimensions
   - Handles scrolling to different positions
   - Temporarily hides scrollbars

2. **Background Script** (`background.js`):
   - Coordinates the capture process
   - Takes screenshots of each viewport position
   - Stitches tiles together using OffscreenCanvas

3. **Popup** (`popup.html/js/css`):
   - Provides user interface
   - Manages user preferences
   - Triggers capture process

## Technical Details

- Uses Chrome Extension Manifest V3
- Implements tile-based capture for large pages
- Uses OffscreenCanvas API for image stitching
- Handles fixed/sticky elements properly
- Preserves original scroll position after capture

## Limitations

- Cannot capture Chrome internal pages (chrome://, chrome-extension://)
- Some heavily dynamic content may require page stabilization
- Very large pages may take longer to process

## Permissions

- `activeTab`: Access to current tab for screenshot
- `scripting`: Inject content script for scrolling
- `storage`: Save user preferences
- `<all_urls>`: Work on any website

## Troubleshooting

If the extension doesn't work:
1. Ensure you've granted necessary permissions
2. Try refreshing the page before capturing
3. Check if the page allows extensions (some sites block them)
4. Look for errors in Chrome DevTools console

## License

Free to use and modify.