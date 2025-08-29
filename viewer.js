let currentZoom = 100;
let imageUrl = null;
let imageBlob = null;

// Load image immediately from storage
window.addEventListener('DOMContentLoaded', async () => {
  try {
    const result = await chrome.storage.local.get(['tempImageUrl', 'tempImageSize']);
    if (result.tempImageUrl) {
      // Display the image
      await displayImage(result.tempImageUrl, result.tempImageSize);
      
      // Clear the temporary storage
      chrome.storage.local.remove(['tempImageUrl', 'tempImageSize']);
    } else {
      // Fallback: wait for message
      chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
        if (request.action === 'displayImage') {
          displayImage(request.imageUrl, request.sizeMB);
        }
      });
    }
  } catch (error) {
    console.error('Error loading image from storage:', error);
    showError('Failed to load screenshot from storage');
  }
});

async function displayImage(url, sizeMB) {
  imageUrl = url;
  const container = document.getElementById('imageContainer');
  const info = document.getElementById('imageInfo');
  
  try {
    // Update loading message with size info
    if (sizeMB) {
      container.innerHTML = `
        <div class="loading">
          <div class="loading-spinner"></div>
          <div>Loading ${sizeMB.toFixed(2)} MB screenshot...</div>
          <div style="color: #aaa; font-size: 12px; margin-top: 10px;">Large images may take a moment</div>
        </div>
      `;
    }
    
    // For very large data URLs, convert to blob first for better performance
    if (url.startsWith('data:') && sizeMB > 5) {
      const loadingText = container.querySelector('.loading div:nth-child(2)');
      if (loadingText) {
        loadingText.textContent = 'Processing large image...';
      }
      
      // Convert to blob in chunks to avoid blocking
      const response = await fetch(url);
      imageBlob = await response.blob();
      
      // Create a new blob URL for display
      url = URL.createObjectURL(imageBlob);
    } else if (url.startsWith('blob:')) {
      // Get blob for operations
      const response = await fetch(url);
      imageBlob = await response.blob();
    } else if (url.startsWith('data:')) {
      // Small data URL, get blob for operations
      const response = await fetch(url);
      imageBlob = await response.blob();
    }
    
    // Create image element
    const img = document.createElement('img');
    img.id = 'screenshotImage';
    
    // Set up load handler before setting src
    img.onload = () => {
      // Clear loading state
      container.innerHTML = '';
      container.appendChild(img);
      
      // Show zoom controls
      document.getElementById('zoomControls').style.display = 'flex';
      
      // Update info
      const dimensions = `${img.naturalWidth} × ${img.naturalHeight}px`;
      const size = sizeMB ? `${sizeMB.toFixed(2)} MB` : '';
      info.textContent = `${dimensions} ${size ? '• ' + size : ''}`;
      
      // Fit to window initially
      fitToWindow();
      
      // Clean up blob URL if we created one
      if (url.startsWith('blob:') && url !== imageUrl) {
        setTimeout(() => URL.revokeObjectURL(url), 1000);
      }
    };
    
    img.onerror = () => {
      showError('Failed to load screenshot. The image may be too large or corrupted.');
    };
    
    // Now set the source to trigger loading
    img.src = url;
    
  } catch (error) {
    console.error('Error displaying image:', error);
    showError('Failed to display screenshot: ' + error.message);
  }
}

function showError(message) {
  const container = document.getElementById('imageContainer');
  container.innerHTML = `<div class="error">${message}</div>`;
}

// Zoom controls
document.getElementById('zoomInBtn').addEventListener('click', () => {
  if (currentZoom < 200) {
    currentZoom += 25;
    applyZoom();
  }
});

document.getElementById('zoomOutBtn').addEventListener('click', () => {
  if (currentZoom > 25) {
    currentZoom -= 25;
    applyZoom();
  }
});

function applyZoom() {
  const img = document.getElementById('screenshotImage');
  if (img) {
    img.style.width = currentZoom + '%';
    img.style.maxWidth = 'none';
    document.getElementById('zoomLevel').textContent = currentZoom + '%';
  }
}

function fitToWindow() {
  const img = document.getElementById('screenshotImage');
  if (img) {
    img.style.width = '';
    img.style.maxWidth = '100%';
    currentZoom = 100;
    document.getElementById('zoomLevel').textContent = 'Fit';
  }
}

// Action buttons
document.getElementById('fitBtn').addEventListener('click', fitToWindow);

document.getElementById('downloadBtn').addEventListener('click', async () => {
  if (imageBlob) {
    const url = URL.createObjectURL(imageBlob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `screenshot_${Date.now()}.png`;
    a.click();
    URL.revokeObjectURL(url);
  } else if (imageUrl) {
    // Fallback: open in new tab for manual save
    window.open(imageUrl, '_blank');
  }
});

document.getElementById('copyBtn').addEventListener('click', async () => {
  if (imageBlob) {
    try {
      await navigator.clipboard.write([
        new ClipboardItem({ 'image/png': imageBlob })
      ]);
      
      // Show feedback
      const btn = document.getElementById('copyBtn');
      const originalText = btn.textContent;
      btn.textContent = '✓ Copied!';
      btn.style.background = '#28a745';
      
      setTimeout(() => {
        btn.textContent = originalText;
        btn.style.background = '';
      }, 2000);
      
    } catch (error) {
      console.error('Failed to copy:', error);
      alert('Failed to copy image to clipboard');
    }
  }
});

// Keyboard shortcuts
document.addEventListener('keydown', (e) => {
  if (e.key === '+' || e.key === '=') {
    document.getElementById('zoomInBtn').click();
  } else if (e.key === '-') {
    document.getElementById('zoomOutBtn').click();
  } else if (e.key === '0') {
    fitToWindow();
  } else if (e.ctrlKey && e.key === 's') {
    e.preventDefault();
    document.getElementById('downloadBtn').click();
  } else if (e.ctrlKey && e.key === 'c') {
    e.preventDefault();
    document.getElementById('copyBtn').click();
  }
});

// Check URL parameters for direct image display
const urlParams = new URLSearchParams(window.location.search);
const directImageUrl = urlParams.get('url');
if (directImageUrl) {
  displayImage(directImageUrl);
}