// Background service worker for coordinating screenshot capture

// Quota management for Chrome API rate limiting
class QuotaManager {
  constructor() {
    this.captureTimestamps = [];
    this.MAX_CAPTURES_PER_SECOND = 1; // Conservative limit (Chrome allows 2, but we'll use 1)
    this.MIN_DELAY_MS = 1000; // Minimum 1 second between captures
  }

  async waitForQuota() {
    const now = Date.now();
    
    // Remove timestamps older than 1 second
    this.captureTimestamps = this.captureTimestamps.filter(
      timestamp => now - timestamp < 1000
    );
    
    // If we've hit the rate limit, calculate wait time
    if (this.captureTimestamps.length >= this.MAX_CAPTURES_PER_SECOND) {
      const oldestTimestamp = this.captureTimestamps[0];
      const waitTime = Math.max(0, 1000 - (now - oldestTimestamp) + 100); // +100ms buffer
      
      if (waitTime > 0) {
        console.log(`Rate limit: waiting ${waitTime}ms before next capture`);
        await new Promise(resolve => setTimeout(resolve, waitTime));
      }
    }
    
    // Record this capture
    this.captureTimestamps.push(Date.now());
  }
}

const quotaManager = new QuotaManager();

chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
  if (request.action === 'captureFullPage') {
    captureFullPageScreenshot(sender.tab.id, request.hasFixedElements)
      .then(dataUrl => {
        sendResponse({ success: true, dataUrl });
      })
      .catch(error => {
        console.error('Screenshot capture failed:', error);
        sendResponse({ success: false, error: error.message });
      });
    return true; // Keep message channel open for async response
  }
});

async function captureFullPageScreenshot(tabId, hasFixedElements = false) {
  try {
    // First, get page dimensions from content script
    const dimensions = await chrome.tabs.sendMessage(tabId, { 
      action: 'getPageDimensions' 
    });
    
    if (!dimensions) {
      throw new Error('Failed to get page dimensions');
    }

    // Decide capture strategy based on page size
    const strategy = selectCaptureStrategy(dimensions);
    console.log(`Using capture strategy: ${strategy.name}`);
    
    // Capture screenshots with selected strategy
    const tiles = await captureTilesWithStrategy(tabId, dimensions, strategy, hasFixedElements);
    
    // Stitch tiles together
    const fullPageDataUrl = await stitchTiles(tiles, dimensions);
    
    return fullPageDataUrl;
  } catch (error) {
    console.error('Error in captureFullPageScreenshot:', error);
    throw error;
  }
}

function selectCaptureStrategy(dimensions) {
  const viewportArea = dimensions.viewportWidth * dimensions.viewportHeight;
  const totalArea = dimensions.totalWidth * dimensions.totalHeight;
  const tileCount = Math.ceil(totalArea / viewportArea);
  
  if (tileCount <= 2) {
    return {
      name: 'fast',
      scrollDelay: 100,
      captureDelay: 500
    };
  } else if (tileCount <= 6) {
    return {
      name: 'standard',
      scrollDelay: 200,
      captureDelay: 1000
    };
  } else {
    return {
      name: 'conservative',
      scrollDelay: 300,
      captureDelay: 1500 // Very conservative for large pages
    };
  }
}

async function captureTilesWithStrategy(tabId, dimensions, strategy, hasFixedElements = false) {
  const tiles = [];
  const viewportWidth = dimensions.viewportWidth;
  const viewportHeight = dimensions.viewportHeight;
  const totalWidth = dimensions.totalWidth;
  const totalHeight = dimensions.totalHeight;
  
  // Calculate number of tiles needed
  const horizontalTiles = Math.ceil(totalWidth / viewportWidth);
  const verticalTiles = Math.ceil(totalHeight / viewportHeight);
  const totalTiles = horizontalTiles * verticalTiles;
  
  let capturedTiles = 0;
  let retryCount = 0;
  const MAX_RETRIES = 3;
  
  // Notify start
  await chrome.tabs.sendMessage(tabId, {
    action: 'captureStarted',
    totalTiles,
    strategy: strategy.name
  });
  
  // Hide progress indicator before starting capture
  await chrome.tabs.sendMessage(tabId, {
    action: 'hideProgressBeforeCapture'
  });
  
  // Wait for DOM to update
  await new Promise(resolve => setTimeout(resolve, 100));
  
  // Capture each tile with rate limiting
  for (let y = 0; y < verticalTiles; y++) {
    for (let x = 0; x < horizontalTiles; x++) {
      const isFirstTile = (x === 0 && y === 0);
      
      // For the first tile, temporarily restore fixed elements
      if (isFirstTile && hasFixedElements) {
        await chrome.tabs.sendMessage(tabId, {
          action: 'restoreHiddenElements'
        });
        // Wait for DOM update
        await new Promise(resolve => setTimeout(resolve, 100));
      }
      
      // For the last row/column, ensure we capture from the actual edge
      let scrollX, scrollY, tileX, tileY;
      
      // Handle horizontal positioning
      if (x === horizontalTiles - 1 && totalWidth > viewportWidth) {
        // Last column: capture from right edge
        scrollX = totalWidth - viewportWidth;
        tileX = scrollX;
      } else {
        // Normal column
        scrollX = x * viewportWidth;
        tileX = scrollX;
      }
      
      // Handle vertical positioning  
      if (y === verticalTiles - 1 && totalHeight > viewportHeight) {
        // Last row: capture from bottom edge
        scrollY = totalHeight - viewportHeight;
        tileY = scrollY;
      } else {
        // Normal row
        scrollY = y * viewportHeight;
        tileY = scrollY;
      }
      
      let captured = false;
      let attempts = 0;
      
      while (!captured && attempts < MAX_RETRIES) {
        try {
          attempts++;
          
          // Scroll to position
          await chrome.tabs.sendMessage(tabId, {
            action: 'scrollTo',
            x: scrollX,
            y: scrollY
          });
          
          // Wait for scroll to complete and page to stabilize
          await new Promise(resolve => setTimeout(resolve, strategy.scrollDelay));
          
          // Wait for quota availability
          await quotaManager.waitForQuota();
          
          // Capture visible area
          const dataUrl = await chrome.tabs.captureVisibleTab(null, {
            format: 'png'
          });
          
          // Calculate the actual tile dimensions and position
          const tileWidth = Math.min(viewportWidth, totalWidth - tileX);
          const tileHeight = Math.min(viewportHeight, totalHeight - tileY);
          
          tiles.push({
            dataUrl,
            x: tileX,      // Where to place this tile on the canvas
            y: tileY,      // Where to place this tile on the canvas
            width: tileWidth,   // How much of this tile we need
            height: tileHeight, // How much of this tile we need
            sourceX: 0,    // Where in the captured image to start copying from
            sourceY: 0,    // Where in the captured image to start copying from
            viewportWidth: viewportWidth,  // Full captured size
            viewportHeight: viewportHeight // Full captured size
          });
          
          captured = true;
          capturedTiles++;
          
          // After capturing first tile, hide fixed elements again
          if (isFirstTile && hasFixedElements) {
            await chrome.tabs.sendMessage(tabId, {
              action: 'hideProgressBeforeCapture'
            });
            // Wait for DOM update
            await new Promise(resolve => setTimeout(resolve, 100));
          }
          
          // Send progress update
          await chrome.tabs.sendMessage(tabId, {
            action: 'updateProgress',
            current: capturedTiles,
            total: totalTiles,
            percentage: Math.round((capturedTiles / totalTiles) * 100)
          });
          
        } catch (captureError) {
          console.error(`Attempt ${attempts} failed for tile (${x}, ${y}):`, captureError);
          
          if (captureError.message && captureError.message.includes('quota')) {
            // Hit rate limit, wait exponentially longer
            const backoffDelay = Math.min(5000, 1000 * Math.pow(2, attempts));
            console.log(`Rate limit hit, backing off for ${backoffDelay}ms`);
            await new Promise(resolve => setTimeout(resolve, backoffDelay));
          } else if (attempts >= MAX_RETRIES) {
            // Max retries reached, skip this tile or fail
            console.error(`Failed to capture tile (${x}, ${y}) after ${MAX_RETRIES} attempts`);
            throw captureError;
          }
        }
      }
      
      // Additional delay between captures based on strategy
      if (capturedTiles < totalTiles) {
        await new Promise(resolve => setTimeout(resolve, strategy.captureDelay));
      }
    }
  }
  
  // Restore original scroll position
  await chrome.tabs.sendMessage(tabId, {
    action: 'scrollTo',
    x: dimensions.originalScrollX,
    y: dimensions.originalScrollY
  });
  
  // Restore any hidden elements after capture
  await chrome.tabs.sendMessage(tabId, {
    action: 'restoreHiddenElements'
  });
  
  return tiles;
}

async function stitchTiles(tiles, dimensions) {
  try {
    const canvas = new OffscreenCanvas(dimensions.totalWidth, dimensions.totalHeight);
    const ctx = canvas.getContext('2d');
    
    if (tiles.length === 0) {
      throw new Error('No tiles to stitch');
    }
    
    console.log(`Stitching ${tiles.length} tiles into ${dimensions.totalWidth}x${dimensions.totalHeight} image`);
    
    // Process each tile using createImageBitmap (available in Service Workers)
    for (const tile of tiles) {
      try {
        // Convert data URL to blob
        const response = await fetch(tile.dataUrl);
        const blob = await response.blob();
        
        // Create image bitmap from blob
        const imageBitmap = await createImageBitmap(blob);
        
        // For edge tiles that were captured from bottom/right edges,
        // we need to calculate the correct source rectangle
        let sourceX = tile.sourceX || 0;
        let sourceY = tile.sourceY || 0;
        
        // If this tile was captured from the bottom/right edge,
        // we need to take the correct portion from the captured image
        if (tile.viewportWidth && tile.x + tile.width === dimensions.totalWidth && tile.width < tile.viewportWidth) {
          // Right edge tile - take from the right side of captured image
          sourceX = tile.viewportWidth - tile.width;
        }
        
        if (tile.viewportHeight && tile.y + tile.height === dimensions.totalHeight && tile.height < tile.viewportHeight) {
          // Bottom edge tile - take from the bottom side of captured image  
          sourceY = tile.viewportHeight - tile.height;
        }
        
        // Draw the tile using the correct source and destination rectangles
        ctx.drawImage(
          imageBitmap,
          sourceX, sourceY, tile.width, tile.height,  // Source rectangle
          tile.x, tile.y, tile.width, tile.height      // Destination rectangle
        );
        
        // Clean up the bitmap to free memory
        imageBitmap.close();
        
        console.log(`Drew tile at (${tile.x}, ${tile.y}) with size ${tile.width}x${tile.height}`);
        
      } catch (error) {
        console.error(`Failed to process tile at (${tile.x}, ${tile.y}):`, error);
        throw new Error(`Failed to load tile image at position (${tile.x}, ${tile.y})`);
      }
    }
    
    // Convert canvas to blob and then to data URL
    const blob = await canvas.convertToBlob({ type: 'image/png' });
    
    // Convert blob to data URL
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onloadend = () => resolve(reader.result);
      reader.onerror = () => reject(new Error('Failed to convert image to data URL'));
      reader.readAsDataURL(blob);
    });
    
  } catch (error) {
    console.error('Error in stitchTiles:', error);
    throw error;
  }
}

// Handle extension icon click (optional shortcut)
chrome.action.onClicked.addListener(async (tab) => {
  try {
    // Inject content script if not already present
    await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      files: ['content.js']
    });
    
    // Small delay to ensure script is ready
    await new Promise(resolve => setTimeout(resolve, 100));
    
    // Trigger screenshot capture
    const response = await chrome.tabs.sendMessage(tab.id, {
      action: 'startCapture'
    });
    
    if (response && response.dataUrl) {
      // Download the screenshot if downloads API is available
      if (chrome.downloads && chrome.downloads.download) {
        chrome.downloads.download({
          url: response.dataUrl,
          filename: `fullpage_screenshot_${Date.now()}.png`
        }, (downloadId) => {
          if (chrome.runtime.lastError) {
            console.error('Download failed:', chrome.runtime.lastError);
            // Fallback: open in new tab
            chrome.tabs.create({ url: response.dataUrl });
          }
        });
      } else {
        // Fallback: open in new tab
        chrome.tabs.create({ url: response.dataUrl });
      }
    }
  } catch (error) {
    console.error('Failed to capture screenshot:', error);
  }
});