document.addEventListener('DOMContentLoaded', () => {
  const captureBtn = document.getElementById('captureBtn');
  const statusEl = document.getElementById('status');
  const progressBar = document.getElementById('progressBar');
  const downloadCheckbox = document.getElementById('downloadAutomatically');
  const openInTabCheckbox = document.getElementById('openInNewTab');
  
  // Load saved preferences
  chrome.storage.local.get(['downloadAutomatically', 'openInNewTab'], (result) => {
    downloadCheckbox.checked = result.downloadAutomatically !== false;
    openInTabCheckbox.checked = result.openInNewTab === true;
  });
  
  // Save preferences when changed
  downloadCheckbox.addEventListener('change', () => {
    chrome.storage.local.set({ downloadAutomatically: downloadCheckbox.checked });
  });
  
  openInTabCheckbox.addEventListener('change', () => {
    chrome.storage.local.set({ openInNewTab: openInTabCheckbox.checked });
  });
  
  captureBtn.addEventListener('click', async () => {
    try {
      // Disable button and show progress
      captureBtn.disabled = true;
      showStatus('Capturing page...', 'info');
      progressBar.classList.remove('hidden');
      
      // Get active tab
      const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
      
      if (!tab) {
        throw new Error('No active tab found');
      }
      
      // Check if we can inject into this tab
      if (tab.url.startsWith('chrome://') || tab.url.startsWith('chrome-extension://')) {
        throw new Error('Cannot capture Chrome internal pages');
      }
      
      // Inject content script if needed
      try {
        await chrome.scripting.executeScript({
          target: { tabId: tab.id },
          files: ['content.js']
        });
      } catch (injectionError) {
        console.log('Content script already injected or injection failed:', injectionError);
      }
      
      // Small delay to ensure content script is ready
      await new Promise(resolve => setTimeout(resolve, 100));
      
      // Start capture process with extended timeout for large pages
      showStatus('Capturing page tiles... This may take a moment for large pages.', 'info');
      
      const response = await chrome.tabs.sendMessage(tab.id, {
        action: 'startCapture'
      });
      
      if (response.success && response.dataUrl) {
        // Handle successful capture
        handleCaptureSuccess(response.dataUrl, tab);
      } else {
        throw new Error(response.error || 'Capture failed');
      }
      
    } catch (error) {
      console.error('Screenshot capture error:', error);
      showStatus(`Error: ${error.message}`, 'error');
    } finally {
      captureBtn.disabled = false;
      progressBar.classList.add('hidden');
    }
  });
  
  async function handleCaptureSuccess(dataUrl, tab) {
    const timestamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, -5);
    const filename = `screenshot_${tab.title.replace(/[^a-z0-9]/gi, '_').substring(0, 50)}_${timestamp}.png`;
    
    // Convert data URL to Blob for better handling of large images
    let blobUrl = null;
    let sizeMB = 0;
    try {
      const response = await fetch(dataUrl);
      const blob = await response.blob();
      
      // Check size - if over 1MB, use blob URL for tabs
      sizeMB = blob.size / (1024 * 1024);
      console.log(`Screenshot size: ${sizeMB.toFixed(2)} MB`);
      
      if (sizeMB > 1) {
        // Create blob URL for large images
        blobUrl = URL.createObjectURL(blob);
      }
    } catch (error) {
      console.error('Error processing image:', error);
    }
    
    if (downloadCheckbox.checked) {
      // Check if downloads API is available
      if (chrome.downloads && chrome.downloads.download) {
        // Download the image (data URLs work fine for downloads)
        chrome.downloads.download({
          url: dataUrl,
          filename: filename,
          saveAs: false
        }, (downloadId) => {
          if (chrome.runtime.lastError) {
            console.error('Download error:', chrome.runtime.lastError);
            // Fallback: open in new tab
            openImageInNewTab(blobUrl || dataUrl, sizeMB);
            showStatus('Opened in new tab (download failed)', 'info');
          } else {
            showStatus('Screenshot saved!', 'success');
          }
        });
      } else {
        // Fallback if downloads API not available
        console.error('Downloads API not available');
        openImageInNewTab(blobUrl || dataUrl, sizeMB);
        showStatus('Opened in new tab (downloads not available)', 'info');
      }
    }
    
    if (openInTabCheckbox.checked) {
      // Open in new tab - use blob URL for large images
      openImageInNewTab(blobUrl || dataUrl, sizeMB);
    }
    
    if (!downloadCheckbox.checked && !openInTabCheckbox.checked) {
      // Default to opening in new tab if no option selected
      openImageInNewTab(blobUrl || dataUrl, sizeMB);
      showStatus('Screenshot opened in new tab!', 'success');
    }
  }
  
  function openImageInNewTab(url, sizeMB) {
    // Store the image URL temporarily in chrome.storage for the viewer to retrieve
    chrome.storage.local.set({ 
      tempImageUrl: url, 
      tempImageSize: sizeMB 
    }, () => {
      // Always use viewer for better performance and consistency
      if (sizeMB > 2 || url.startsWith('blob:')) {
        // For large images or blob URLs, use viewer
        chrome.tabs.create({ url: 'viewer.html' });
      } else {
        // For small images, can open directly
        chrome.tabs.create({ url: url });
      }
    });
  }
  
  function copyToClipboard(dataUrl) {
    // Convert data URL to blob
    fetch(dataUrl)
      .then(res => res.blob())
      .then(blob => {
        const item = new ClipboardItem({ 'image/png': blob });
        navigator.clipboard.write([item]);
      })
      .catch(err => {
        console.error('Failed to copy to clipboard:', err);
      });
  }
  
  function showStatus(message, type) {
    statusEl.textContent = message;
    statusEl.className = `status ${type}`;
    statusEl.classList.remove('hidden');
    
    // Auto-hide after 3 seconds for success/info messages
    if (type !== 'error') {
      setTimeout(() => {
        statusEl.classList.add('hidden');
      }, 3000);
    }
  }
});