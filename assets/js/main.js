/* ==========================================================================
   SiliconBadgers — page behaviour
   ==========================================================================
   Loaded with `defer`, so the DOM is fully parsed before any of this runs.

   Note: the one script that is NOT in this file is the `js-reveal` class
   toggle in <head>. That has to run before first paint, so it stays inline.
   ========================================================================== */

// Preserve links shared before the homepage was split into separate pages.
(function(){
  if(location.pathname.endsWith('/about.html')){
    const followGraphicLink = () => {
      if(location.hash === '#technology-stack') location.replace('index.html#technology-stack');
    };
    window.addEventListener('hashchange',followGraphicLink);
    followGraphicLink();
    return;
  }
  if(!/(?:^|\/)index\.html$/.test(location.pathname) && !location.pathname.endsWith('/')) return;
  const pages = {
    about:'about.html',
    sponsors:'sponsors.html',leadership:'leadership.html',signup:'join.html'
  };
  function followLegacyLink(){
    const destination = pages[location.hash.slice(1)];
    if(destination) location.replace(destination + location.hash);
  }
  window.addEventListener('hashchange',followLegacyLink);
  followLegacyLink();
})();

// Spread light along the circuit traces closest to a moving mouse.
(() => {
  const background = document.querySelector('.circuit-bg');
  const main = document.getElementById('main-content');
  if (!background || !main) return;
  const preference = matchMedia('(min-width: 751px) and (prefers-reduced-motion: no-preference)');
  const maskUrl = new URL('../css/circuit-mask.css?v=3', document.currentScript.src);
  let maskLink;
  let light;
  let painter;
  let cursor;
  let position;
  let lastPaintTime;
  let frame;

  function prepare() {
    if (preference.matches) {
      window.addEventListener('pointermove', move, {passive: true});
    } else {
      window.removeEventListener('pointermove', move);
      reset();
    }
  }

  function reset() {
    cancelAnimationFrame(frame);
    frame = undefined;
    cursor = undefined;
    position = undefined;
    lastPaintTime = undefined;
    if (light) {
      painter.clear();
      light.classList.remove('is-active');
      light.hidden = true;
    }
  }

  function move(event) {
    if (event.pointerType !== 'mouse') return;
    const {clientX: x, clientY: y} = event;
    if (cursor?.x === x && cursor?.y === y) return;
    cursor = {x, y, time: performance.now()};

    if (painter) {
      schedulePaint();
    } else if (!maskLink) {
      maskLink = document.createElement('link');
      maskLink.rel = 'stylesheet';
      maskLink.href = maskUrl;
      maskLink.addEventListener('load', loadMask, {once: true});
      document.head.append(maskLink);
    }
  }

  async function loadMask() {
    const styles = getComputedStyle(background);
    const mask = new Image();
    mask.src = styles.getPropertyValue('--circuit-trace-mask').trim().slice(1, -1);
    try {
      await mask.decode();
    } catch {
      return;
    }
    const red = styles.getPropertyValue('--uw-red-rgb').trim().split(/\s+/).map(Number);
    light = document.createElement('canvas');
    light.className = 'circuit-trace-glow';
    light.setAttribute('aria-hidden', 'true');
    light.hidden = true;
    painter = makeTracePainter(light, mask, red);
    main.prepend(light);
    if (cursor && performance.now() - cursor.time < 170) schedulePaint();
  }

  function schedulePaint() {
    if (frame === undefined) frame = requestAnimationFrame(paintFrame);
  }

  function paintFrame(now) {
    frame = undefined;
    const elapsed = lastPaintTime === undefined ? 16 : Math.max(0, now - lastPaintTime);
    if (!position || elapsed > 110) {
      position = {x: cursor.x, y: cursor.y};
    } else {
      const approach = 1 - Math.exp(-Math.min(elapsed, 24) / 13);
      position.x += (cursor.x - position.x) * approach;
      position.y += (cursor.y - position.y) * approach;
    }
    if (elapsed > 400) painter.clear();
    lastPaintTime = now;
    painter.draw(position.x, position.y, Math.min(elapsed, 65));
    if (light.hidden) light.hidden = false;
    const isMoving = now - cursor.time < 110;
    light.classList.toggle('is-active', isMoving);
    if (isMoving) schedulePaint();
  }

  function makeTracePainter(canvas, mask, [red, green, blue]) {
    const tile = document.createElement('canvas');
    const {naturalWidth: tileWidth, naturalHeight: tileHeight} = mask;
    tile.width = tileWidth;
    tile.height = tileHeight;
    const tileContext = tile.getContext('2d');
    tileContext.drawImage(mask, 0, 0);
    const rgba = tileContext.getImageData(0, 0, tileWidth, tileHeight).data;
    const alpha = new Uint8Array(tileWidth * tileHeight);
    for (let i = 0; i < alpha.length; i++) alpha[i] = rgba[4 * i + 3];
    const traceCoverage = bridgeTraceGaps(alpha, tileWidth, tileHeight);

    const seedRadius = 24;
    const reach = 124;
    // Leave enough room for every path seeded near the pointer, including diagonal paths.
    const padding = reach + seedRadius + 1;
    const size = 2 * padding + 1;
    const context = canvas.getContext('2d');
    const distances = new Float32Array(size * size);
    const columns = new Uint16Array(size);
    const rows = new Uint32Array(size);
    const byDistance = Array.from({length: reach}, () => []);
    const neighbors = [-size - 1, -size, -size + 1, -1, 1, size - 1, size, size + 1];
    const targetLight = new Map();
    const visibleLight = new Map();
    let pixels;
    let viewportWidth;
    let viewportHeight;
    let canvasLeft;
    let canvasTop;

    function coverage(index) {
      const sample = rows[Math.floor(index / size)] + columns[index % size];
      return traceCoverage[sample];
    }

    function clear() {
      visibleLight.clear();
      context.clearRect(0, 0, canvas.width, canvas.height);
    }

    function draw(x, y, elapsed) {
      const width = document.documentElement.clientWidth;
      const height = document.documentElement.clientHeight;
      if (!width || !height) return;
      if (viewportWidth !== width || viewportHeight !== height) {
        viewportWidth = width;
        viewportHeight = height;
        visibleLight.clear();
      }

      const left = Math.floor(x) - padding;
      const top = Math.floor(y) - padding;
      const tileX = (left % tileWidth + tileWidth) % tileWidth;
      const tileY = (top % tileHeight + tileHeight) % tileHeight;
      for (let i = 0; i < size; i++) {
        columns[i] = (tileX + i) % tileWidth;
        rows[i] = ((tileY + i) % tileHeight) * tileWidth;
      }
      distances.fill(reach);
      targetLight.clear();

      // Compute distance from the precise pointer position to each trace pixel's center.
      const seedX = x - left - .5;
      const seedY = y - top - .5;
      for (let dy = -seedRadius; dy <= seedRadius; dy++) {
        for (let dx = -seedRadius; dx <= seedRadius; dx++) {
          const distance = Math.fround(Math.hypot(padding + dx - seedX, padding + dy - seedY) * reach / seedRadius);
          const index = (padding + dy) * size + padding + dx;
          if (distance >= reach || coverage(index) === 0) continue;
          distances[index] = distance;
          byDistance[Math.floor(distance)].push(index);
        }
      }

      for (let bucket = 0; bucket < reach; bucket++) {
        const queue = byDistance[bucket];
        for (const index of queue) {
          const distance = distances[index];
          if (Math.floor(distance) !== bucket) continue;
          const screenX = left + index % size;
          const screenY = top + Math.floor(index / size);
          if (screenX >= 0 && screenX < width && screenY >= 0 && screenY < height) {
            const tail = Math.min(1, (reach - distance) / 34);
            const strength = 1.2 * (1 - distance / reach) ** 1.4 * tail * tail * (3 - 2 * tail);
            const pixel = screenY * width + screenX;
            const target = Math.min(255, coverage(index) * strength);
            if (target >= .5) {
              targetLight.set(pixel, target);
              if (!visibleLight.has(pixel)) visibleLight.set(pixel, 0);
            }
          }

          const next = Math.fround(distance + 1);
          if (next >= reach) continue;
          const nextQueue = byDistance[Math.floor(next)];
          for (const offset of neighbors) {
            const neighbor = index + offset;
            if (distances[neighbor] <= next || coverage(neighbor) === 0) continue;
            distances[neighbor] = next;
            nextQueue.push(neighbor);
          }
        }
        queue.length = 0;
      }

      // Blend at fixed screen coordinates so traces can fade in and out independently.
      const rise = 1 - Math.exp(-elapsed / 28);
      const release = 1 - Math.exp(-elapsed / 52);
      let leftLit = width;
      let rightLit = -1;
      let topLit = height;
      let bottomLit = -1;
      for (const [index, previous] of visibleLight) {
        const target = targetLight.get(index) ?? 0;
        const power = previous + (target - previous) * (target > previous ? rise : release);
        const opacity = Math.round(power);
        if (opacity || target >= .5) visibleLight.set(index, power);
        else visibleLight.delete(index);

        if (!opacity) continue;
        const column = index % width;
        const row = Math.floor(index / width);
        leftLit = Math.min(leftLit, column);
        rightLit = Math.max(rightLit, column);
        topLit = Math.min(topLit, row);
        bottomLit = Math.max(bottomLit, row);
      }

      if (leftLit > rightLit) {
        context.clearRect(0, 0, canvas.width, canvas.height);
        return;
      }

      // Reuse a small bitmap as the lit area moves. The shadow only filters this area.
      const grid = 64;
      const imageLeft = Math.floor(leftLit / grid) * grid;
      const imageTop = Math.floor(topLit / grid) * grid;
      const imageWidth = Math.ceil((rightLit + 1) / grid) * grid - imageLeft;
      const imageHeight = Math.ceil((bottomLit + 1) / grid) * grid - imageTop;
      if (canvasLeft !== imageLeft || canvasTop !== imageTop) {
        canvasLeft = imageLeft;
        canvasTop = imageTop;
        canvas.style.transform = `translate(${imageLeft}px,${imageTop}px)`;
      }
      if (!pixels || pixels.width !== imageWidth || pixels.height !== imageHeight) {
        canvas.width = imageWidth;
        canvas.height = imageHeight;
        pixels = context.createImageData(imageWidth, imageHeight);
      } else {
        pixels.data.fill(0);
      }
      for (const [index, power] of visibleLight) {
        const opacity = Math.round(power);
        if (!opacity) continue;
        const x = index % width - imageLeft;
        const y = Math.floor(index / width) - imageTop;
        const pixel = 4 * (y * imageWidth + x);
        pixels.data[pixel] = red;
        pixels.data[pixel + 1] = green;
        pixels.data[pixel + 2] = blue;
        pixels.data[pixel + 3] = opacity;
      }
      context.putImageData(pixels, 0, 0);
    }

    return {draw, clear};
  }

  function bridgeTraceGaps(alpha, width, height) {
    const coverage = alpha.slice();
    const directions = [1, width, width + 1, width - 1];
    for (let y = 2; y < height - 2; y++) {
      for (let x = 2; x < width - 2; x++) {
        const pixel = y * width + x;
        if (alpha[pixel]) continue;
        for (const step of directions) {
          const edge = Math.min(alpha[pixel - step], alpha[pixel + step]);
          if (edge < 85 || alpha[pixel - 2 * step] < 51 || alpha[pixel + 2 * step] < 51) continue;
          coverage[pixel] = Math.round(edge / 2);
          break;
        }
      }
    }
    return coverage;
  }

  preference.addEventListener('change', prepare);
  document.documentElement.addEventListener('pointerleave', reset);
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) reset();
  });
  prepare();
})();


/* --------------------------------------------------------------------------
   FAQ accordion — opening one item closes the others.
   -------------------------------------------------------------------------- */
document.querySelectorAll('.faq-item').forEach(item=>{
  item.querySelector('.faq-q').addEventListener('click',()=>{
    const wasOpen = item.classList.contains('open');
    document.querySelectorAll('.faq-item.open').forEach(i=>i.classList.remove('open'));
    if(!wasOpen) item.classList.add('open');
  });
});


/* --------------------------------------------------------------------------
   Scroll progress bar
   -------------------------------------------------------------------------- */
const progressBar = document.getElementById('scrollProgress');
function updateProgress(){
  const scrollTop = window.scrollY;
  const docHeight = document.documentElement.scrollHeight - window.innerHeight;
  const pct = docHeight > 0 ? (scrollTop / docHeight) * 100 : 0;
  progressBar.style.width = pct + '%';
}
window.addEventListener('scroll', updateProgress, {passive:true});
updateProgress();


/* --------------------------------------------------------------------------
   Scroll reveal
   -------------------------------------------------------------------------- */
const revealEls = Array.from(document.querySelectorAll('.reveal, .reveal-stagger'));

function revealAllNow(){
  revealEls.forEach(el=>el.classList.add('in-view'));
}

function checkRevealManually(){
  const vh = window.innerHeight || document.documentElement.clientHeight;
  revealEls.forEach(el=>{
    if(el.classList.contains('in-view')) return;
    const rect = el.getBoundingClientRect();
    if(rect.top < vh - 60 && rect.bottom > 0){
      el.classList.add('in-view');
    }
  });
}

if('IntersectionObserver' in window){
  try{
    const revealObserver = new IntersectionObserver((entries)=>{
      entries.forEach(entry=>{
        if(entry.isIntersecting){
          entry.target.classList.add('in-view');
          revealObserver.unobserve(entry.target);
        }
      });
    }, {threshold:0.12, rootMargin:'0px 0px -60px 0px'});
    revealEls.forEach(el=>revealObserver.observe(el));
  }catch(e){
    revealAllNow();
  }
} else {
  revealAllNow();
}

// belt-and-suspenders: some in-app/webview browsers don't fire
// IntersectionObserver reliably (e.g. custom scroll containers), so also
// check manually on scroll/resize, and force everything visible after a
// short delay no matter what, so content is never stuck invisible.
window.addEventListener('scroll', checkRevealManually, {passive:true});
window.addEventListener('resize', checkRevealManually, {passive:true});
checkRevealManually();
setTimeout(checkRevealManually, 500);
// The manual visibility check above is the fallback; offscreen sections reveal on arrival.


/* --------------------------------------------------------------------------
   Mobile nav
   --------------------------------------------------------------------------
   The open/close itself works with plain CSS via the hidden checkbox
   (#navCheck) and :checked, so the menu functions even if this never runs.
   This just adds the nicety of auto-closing the menu after tapping a link.
   -------------------------------------------------------------------------- */
(function(){
  const check = document.getElementById('navCheck');
  const links = document.getElementById('navLinks');
  if(!check || !links) return;
  links.querySelectorAll('a').forEach(a=>{
    a.addEventListener('click', ()=>{ check.checked = false; });
  });
})();


/* --------------------------------------------------------------------------
   Contact form -> Cloudflare Worker -> Slack
   --------------------------------------------------------------------------
   Posts to a small Cloudflare Worker (source lives in
   /cloudflare-worker-contact-relay.js at the repo root) which forwards the
   message to Slack server-side. This keeps the Slack webhook URL out of the
   site's public JS entirely, and lets us read a real success/failure
   response back, instead of the no-cors "hope it worked" approach.
   -------------------------------------------------------------------------- */
(function(){
  const CONTACT_ENDPOINT = "https://plain-math-263a.siliconbadgers.workers.dev";

  const form = document.getElementById('contactForm');
  if(!form) return;
  const statusEl = document.getElementById('contactStatus');
  const submitBtn = document.getElementById('contactSubmit');

  form.addEventListener('submit', async function(e){
    e.preventDefault();

    const name = document.getElementById('contactName').value.trim();
    const email = document.getElementById('contactEmail').value.trim();
    const message = document.getElementById('contactMessage').value.trim();
    if(!name || !email || !message) return;

    submitBtn.disabled = true;
    submitBtn.textContent = "Sending...";
    statusEl.textContent = "";
    statusEl.className = "form-status";

    try{
      const res = await fetch(CONTACT_ENDPOINT, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name, email, message })
      });
      if(!res.ok) throw new Error("Bad response: " + res.status);
      form.reset();
      statusEl.textContent = "Sent! Thanks for reaching out.";
      statusEl.className = "form-status success";
    }catch(err){
      statusEl.textContent = "Something went wrong. Please try again or reach us on Discord.";
      statusEl.className = "form-status error";
    }finally{
      submitBtn.disabled = false;
      submitBtn.textContent = "Send message";
    }
  });
})();
