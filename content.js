// Content script for handling page dimensions and scrolling

// Guard against multiple injections
if (!window.__fullPageScreenshotInjected) {
  window.__fullPageScreenshotInjected = true;
  
  // Wrap everything in IIFE to avoid global scope pollution
  (() => {
    'use strict';
    
    let originalScrollPosition = { x: 0, y: 0 };
    let progressElement = null;
    let currentlyHiddenElements = [];

    chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
      if (request.action === 'getPageDimensions') {
        const dimensions = getPageDimensions();
        sendResponse(dimensions);
      } else if (request.action === 'scrollTo') {
        // Hide the blocking overlay before each capture
        if (blockingOverlayElement) {
          blockingOverlayElement.style.visibility = 'hidden';
        }
        scrollToPosition(request.x, request.y);
        sendResponse({ success: true });
      } else if (request.action === 'startCapture') {
        initiateCapture().then(sendResponse);
        return true; // Keep message channel open
      } else if (request.action === 'captureStarted') {
        console.log(`Starting capture: ${request.totalTiles} tiles using ${request.strategy} strategy`);
        // Don't show visual indicator to avoid it appearing in screenshots
        // Only log to console for debugging
      } else if (request.action === 'hideProgressBeforeCapture') {
        hideProgressIndicator();
        hideAllExtensionElements();
        // The blocking overlay is already hidden via visibility in scrollTo
        // Re-hide the fixed elements after first tile capture
        if (currentlyHiddenElements.length > 0) {
          currentlyHiddenElements.forEach(element => {
            element.style.display = 'none';
          });
        }
        sendResponse({ success: true });
      } else if (request.action === 'updateProgress') {
        console.log(`Capture progress: ${request.current}/${request.total} tiles (${request.percentage}%)`);
        // Show the overlay again after capture
        if (blockingOverlayElement) {
          blockingOverlayElement.style.visibility = 'visible';
          // Update progress text if needed
          const progressText = blockingOverlayElement.querySelector('.capture-progress-text');
          if (progressText) {
            progressText.textContent = `Capturing: ${request.percentage}% complete`;
          }
        }
        // Don't show visual progress to avoid it appearing in screenshots
      } else if (request.action === 'restoreHiddenElements') {
        // Temporarily restore fixed elements for first tile capture
        if (currentlyHiddenElements.length > 0) {
          currentlyHiddenElements.forEach(element => {
            if (element.dataset.originalFixedDisplay) {
              element.style.display = element.dataset.originalFixedDisplay === 'none' ? 'none' : '';
            }
          });
        }
        sendResponse({ success: true });
      } else if (request.action === 'captureFixedElements') {
        // Temporarily show fixed elements, capture them, then hide again
        const fixedData = captureFixedElementsData();
        sendResponse(fixedData);
      }
    });

    function getPageDimensions() {
      // Store original scroll position
      originalScrollPosition = {
        x: window.pageXOffset || document.documentElement.scrollLeft,
        y: window.pageYOffset || document.documentElement.scrollTop
      };

      // Get various dimension measurements
      const body = document.body;
      const html = document.documentElement;

      // Calculate total page dimensions including scrollable content
      const totalHeight = Math.max(
        body.scrollHeight,
        body.offsetHeight,
        html.clientHeight,
        html.scrollHeight,
        html.offsetHeight
      );

      const totalWidth = Math.max(
        body.scrollWidth,
        body.offsetWidth,
        html.clientWidth,
        html.scrollWidth,
        html.offsetWidth
      );

      // Get viewport dimensions
      const viewportWidth = Math.min(
        window.innerWidth,
        document.documentElement.clientWidth
      );
      
      const viewportHeight = Math.min(
        window.innerHeight,
        document.documentElement.clientHeight
      );

      return {
        totalWidth,
        totalHeight,
        viewportWidth,
        viewportHeight,
        originalScrollX: originalScrollPosition.x,
        originalScrollY: originalScrollPosition.y,
        devicePixelRatio: window.devicePixelRatio || 1
      };
    }

    function scrollToPosition(x, y) {
      window.scrollTo({
        left: x,
        top: y,
        behavior: 'instant'
      });
    }

    async function initiateCapture() {
      try {
        // Create blocking overlay to prevent user interaction
        const overlay = createBlockingOverlay();
        
        // Disable scroll events
        disableUserInteraction();
        
        // Hide scrollbars temporarily
        hideScrollbars();
        
        // Always hide fixed/sticky elements to avoid duplication in tiles
        currentlyHiddenElements = hideFixedElements();
        
        // Send message to background script to start capture
        const response = await chrome.runtime.sendMessage({
          action: 'captureFullPage',
          hasFixedElements: currentlyHiddenElements.length > 0
        });
        
        // Restore fixed/sticky elements
        if (currentlyHiddenElements.length > 0) {
          restoreFixedElements(currentlyHiddenElements);
          currentlyHiddenElements = []; // Clear the reference
        }
        
        // Restore scrollbars
        showScrollbars();
        
        // Re-enable user interaction
        enableUserInteraction();
        
        // Remove blocking overlay
        removeBlockingOverlay(overlay);
        
        // Restore original scroll position
        scrollToPosition(originalScrollPosition.x, originalScrollPosition.y);
        
        return response;
      } catch (error) {
        console.error('Error initiating capture:', error);
        showScrollbars();
        enableUserInteraction();
        removeBlockingOverlay();
        return { success: false, error: error.message };
      }
    }

    function hideScrollbars() {
      // Create and inject CSS to hide scrollbars
      const style = document.createElement('style');
      style.id = 'screenshot-hide-scrollbars';
      style.textContent = `
        ::-webkit-scrollbar {
          display: none !important;
        }
        * {
          scrollbar-width: none !important;
          -ms-overflow-style: none !important;
        }
        html, body {
          overflow: auto !important;
        }
      `;
      document.head.appendChild(style);
    }

    function showScrollbars() {
      // Remove the injected CSS
      const style = document.getElementById('screenshot-hide-scrollbars');
      if (style) {
        style.remove();
      }
    }

    // Hide fixed/sticky elements to prevent duplication in tiles
    function hideFixedElements() {
      const hiddenElements = [];
      
      // Find all fixed and sticky elements
      const allElements = document.querySelectorAll('*');
      allElements.forEach(element => {
        const computed = window.getComputedStyle(element);
        if (computed.position === 'fixed' || computed.position === 'sticky') {
          // Store original display value
          const originalDisplay = computed.display;
          element.dataset.originalFixedDisplay = originalDisplay;
          element.style.display = 'none';
          hiddenElements.push(element);
          console.log(`Hiding fixed/sticky element: ${element.tagName}.${element.className}`);
        }
      });
      
      console.log(`Hidden ${hiddenElements.length} fixed/sticky elements`);
      return hiddenElements;
    }

    function restoreFixedElements(hiddenElements) {
      hiddenElements.forEach(element => {
        if (element.dataset.originalFixedDisplay) {
          element.style.display = element.dataset.originalFixedDisplay === 'none' ? 'none' : '';
          delete element.dataset.originalFixedDisplay;
        }
      });
      console.log(`Restored ${hiddenElements.length} fixed/sticky elements`);
    }
    
    function captureFixedElementsData() {
      // Get info about fixed/sticky elements for the first tile
      const fixedElements = [];
      const allElements = document.querySelectorAll('*');
      
      allElements.forEach(element => {
        const computed = window.getComputedStyle(element);
        if (computed.position === 'fixed' || computed.position === 'sticky') {
          const rect = element.getBoundingClientRect();
          if (rect.width > 0 && rect.height > 0) {
            fixedElements.push({
              position: computed.position,
              top: rect.top,
              left: rect.left,
              width: rect.width,
              height: rect.height,
              zIndex: computed.zIndex || 'auto'
            });
          }
        }
      });
      
      return { 
        hasFixedElements: fixedElements.length > 0,
        elements: fixedElements 
      };
    }

    function showProgressIndicator(totalTiles) {
      // Remove existing progress if any
      hideProgressIndicator();
      
      // Create progress overlay
      progressElement = document.createElement('div');
      progressElement.id = 'screenshot-progress-indicator';
      progressElement.innerHTML = `
        <div style="
          position: fixed;
          top: 20px;
          right: 20px;
          background: rgba(102, 126, 234, 0.95);
          color: white;
          padding: 12px 20px;
          border-radius: 8px;
          font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif;
          font-size: 14px;
          z-index: 2147483647;
          box-shadow: 0 4px 12px rgba(0,0,0,0.15);
          min-width: 200px;
        ">
          <div style="margin-bottom: 8px;">Capturing screenshot...</div>
          <div style="
            background: rgba(255,255,255,0.3);
            height: 4px;
            border-radius: 2px;
            overflow: hidden;
          ">
            <div id="screenshot-progress-bar" style="
              background: white;
              height: 100%;
              width: 0%;
              transition: width 0.3s ease;
            "></div>
          </div>
          <div style="margin-top: 4px; font-size: 12px; opacity: 0.9;">
            <span id="screenshot-progress-text">0%</span> • ${totalTiles} tiles
          </div>
        </div>
      `;
      document.body.appendChild(progressElement);
    }

    function updateProgressIndicator(percentage) {
      if (progressElement) {
        const progressBar = document.getElementById('screenshot-progress-bar');
        const progressText = document.getElementById('screenshot-progress-text');
        if (progressBar) {
          progressBar.style.width = `${percentage}%`;
        }
        if (progressText) {
          progressText.textContent = `${percentage}%`;
        }
        
        // Auto-hide when complete
        if (percentage >= 100) {
          setTimeout(() => hideProgressIndicator(), 1000);
        }
      }
    }

    function hideProgressIndicator() {
      if (progressElement) {
        progressElement.remove();
        progressElement = null;
      }
    }

    function hideAllExtensionElements() {
      // Hide any extension-injected elements
      const extensionElements = document.querySelectorAll('[id^="screenshot-"], [class*="screenshot-"]');
      extensionElements.forEach(el => {
        if (el && el.parentNode) {
          el.style.display = 'none';
        }
      });
      
      // Also hide the specific progress indicator if it exists
      const progressIndicator = document.getElementById('screenshot-progress-indicator');
      if (progressIndicator) {
        progressIndicator.style.display = 'none';
      }
      
      // Hide any potential notification elements from other extensions
      const notifications = document.querySelectorAll('.extension-notification, .toast-notification, [role="alert"]');
      notifications.forEach(el => {
        const computedStyle = window.getComputedStyle(el);
        if (computedStyle.position === 'fixed' || computedStyle.position === 'absolute') {
          el.dataset.originalDisplay = computedStyle.display;
          el.style.display = 'none';
        }
      });
    }

    function restoreHiddenElements() {
      // Restore extension elements
      const hiddenElements = document.querySelectorAll('[data-original-display]');
      hiddenElements.forEach(el => {
        el.style.display = el.dataset.originalDisplay || '';
        delete el.dataset.originalDisplay;
      });
    }

    // Blocking overlay and interaction management
    let blockingOverlayElement = null;
    let scrollEventHandler = null;
    let keyEventHandler = null;
    let wheelEventHandler = null;
    
    function createBlockingOverlay() {
      blockingOverlayElement = document.createElement('div');
      blockingOverlayElement.id = 'screenshot-blocking-overlay';
      blockingOverlayElement.style.cssText = `
        position: fixed !important;
        top: 0 !important;
        left: 0 !important;
        width: 100vw !important;
        height: 100vh !important;
        background: rgba(0, 0, 0, 0.7) !important;
        z-index: 2147483646 !important;
        cursor: not-allowed !important;
        display: flex !important;
        align-items: center !important;
        justify-content: center !important;
        pointer-events: all !important;
        user-select: none !important;
      `;
      
      const message = document.createElement('div');
      message.style.cssText = `
        background: rgba(102, 126, 234, 0.95) !important;
        color: white !important;
        padding: 20px 30px !important;
        border-radius: 12px !important;
        font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif !important;
        font-size: 16px !important;
        text-align: center !important;
        box-shadow: 0 8px 32px rgba(0,0,0,0.3) !important;
        max-width: 400px !important;
      `;
      message.innerHTML = `
        <div style="margin-bottom: 10px; font-size: 18px; font-weight: 600;">📸 Capturing Screenshot</div>
        <div style="margin-bottom: 10px;">Please don't scroll or click during capture</div>
        <div class="capture-progress-text" style="font-size: 14px; opacity: 0.9;">Preparing capture...</div>
        <div style="margin-top: 15px;">
          <div style="background: rgba(255,255,255,0.2); height: 3px; border-radius: 2px; overflow: hidden;">
            <div style="background: white; height: 100%; width: 30%; animation: progress-slide 2s ease-in-out infinite;"></div>
          </div>
        </div>
      `;
      
      // Add animation style
      const style = document.createElement('style');
      style.textContent = `
        @keyframes progress-slide {
          0% { transform: translateX(-100%); }
          50% { transform: translateX(200%); }
          100% { transform: translateX(400%); }
        }
      `;
      document.head.appendChild(style);
      
      blockingOverlayElement.appendChild(message);
      document.body.appendChild(blockingOverlayElement);
      
      return blockingOverlayElement;
    }
    
    function removeBlockingOverlay(overlay) {
      if (overlay || blockingOverlayElement) {
        const elementToRemove = overlay || blockingOverlayElement;
        if (elementToRemove && elementToRemove.parentNode) {
          elementToRemove.remove();
        }
        blockingOverlayElement = null;
      }
    }
    
    function disableUserInteraction() {
      // Prevent scroll events
      scrollEventHandler = (e) => {
        e.preventDefault();
        e.stopPropagation();
        return false;
      };
      
      // Prevent keyboard navigation
      keyEventHandler = (e) => {
        // Block arrow keys, page up/down, home/end, space
        const blockedKeys = [32, 33, 34, 35, 36, 37, 38, 39, 40];
        if (blockedKeys.includes(e.keyCode)) {
          e.preventDefault();
          e.stopPropagation();
          return false;
        }
      };
      
      // Prevent mouse wheel
      wheelEventHandler = (e) => {
        e.preventDefault();
        e.stopPropagation();
        return false;
      };
      
      // Add event listeners with capture phase to intercept early
      window.addEventListener('scroll', scrollEventHandler, true);
      document.addEventListener('scroll', scrollEventHandler, true);
      window.addEventListener('keydown', keyEventHandler, true);
      window.addEventListener('wheel', wheelEventHandler, { passive: false, capture: true });
      document.addEventListener('wheel', wheelEventHandler, { passive: false, capture: true });
      
      // Disable smooth scrolling temporarily
      document.documentElement.style.scrollBehavior = 'auto';
      document.body.style.scrollBehavior = 'auto';
      
      // Prevent touch scrolling on mobile
      document.body.style.overflow = 'hidden';
      document.documentElement.style.overflow = 'hidden';
    }
    
    function enableUserInteraction() {
      // Remove event listeners
      if (scrollEventHandler) {
        window.removeEventListener('scroll', scrollEventHandler, true);
        document.removeEventListener('scroll', scrollEventHandler, true);
      }
      
      if (keyEventHandler) {
        window.removeEventListener('keydown', keyEventHandler, true);
      }
      
      if (wheelEventHandler) {
        window.removeEventListener('wheel', wheelEventHandler, true);
        document.removeEventListener('wheel', wheelEventHandler, true);
      }
      
      // Restore scrolling
      document.body.style.overflow = '';
      document.documentElement.style.overflow = '';
      document.documentElement.style.scrollBehavior = '';
      document.body.style.scrollBehavior = '';
      
      scrollEventHandler = null;
      keyEventHandler = null;
      wheelEventHandler = null;
    }

    // Initialize content script
    console.log('Full Page Screenshot content script loaded');
  })();
}