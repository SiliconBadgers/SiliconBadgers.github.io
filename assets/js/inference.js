(() => {
  const section = document.querySelector('.inference');
  const desktop = section.querySelector('.inference-desktop');
  const report = section.querySelector('.inference-report');
  const tabs = desktop.querySelectorAll('[data-laptop-view]');
  const taskbarClock = desktop.querySelector('.inference-clock');
  const timeFormat = new Intl.DateTimeFormat('en-US', {hour: '2-digit', minute: '2-digit', hourCycle: 'h23'});
  const narrow = matchMedia('(max-width: 750px)');
  const wideScreen = section.querySelector('.inference-wide .inference-terminal');
  const narrowScreen = section.querySelector('.inference-narrow .inference-terminal');
  const wideFrown = section.querySelector('.inference-wide .inference-frown image');
  const narrowFrown = section.querySelector('.inference-narrow .inference-frown image');

  function positionDesktop() {
    const screen = narrow.matches ? narrowScreen : wideScreen;
    const matrix = screen.getScreenCTM();
    if (!matrix) return;
    const bounds = section.getBoundingClientRect();
    const corner = new DOMPoint(12, -121).matrixTransform(matrix);
    desktop.style.transform = `matrix(${matrix.a}, ${matrix.b}, ${matrix.c}, ${matrix.d}, ${corner.x - bounds.left}, ${corner.y - bounds.top})`;
    desktop.hidden = false;
  }

  // Each layout waits for the image it actually draws before masking the regular face.
  for (const image of [wideFrown, narrowFrown]) {
    const chip = image.closest('.inference-chip-angle');
    image.addEventListener('load', () => chip.classList.add('has-frown'));
    image.addEventListener('error', () => {
      chip.classList.remove('has-frown');
      image.removeAttribute('href');
    });
  }

  function loadFrown() {
    if (report.hidden) return;
    const image = narrow.matches ? narrowFrown : wideFrown;
    if (!image.hasAttribute('href')) image.setAttribute('href', section.dataset.frownSrc);
  }

  for (const tab of tabs) {
    tab.addEventListener('click', () => {
      const timingOpen = tab.dataset.laptopView === 'timing';
      report.hidden = !timingOpen;
      section.classList.toggle('is-timing-failed', timingOpen);
      loadFrown();
      for (const other of tabs) other.setAttribute('aria-pressed', String(other === tab));
    });
  }
  new ResizeObserver(positionDesktop).observe(section.querySelector('.inference-art'));
  narrow.addEventListener('change', positionDesktop);
  narrow.addEventListener('change', loadFrown);
  positionDesktop();
  function updateTaskbarClock() {
    const now = new Date();
    const time = timeFormat.format(now);
    taskbarClock.textContent = time;
    taskbarClock.dateTime = time;
    setTimeout(updateTaskbarClock, 60000 - now.getTime() % 60000);
  }
  updateTaskbarClock();

  const motion = matchMedia('(prefers-reduced-motion: reduce)');
  if (motion.matches) return;

  const flashes = section.querySelectorAll('.inference-mac-flash');
  const connections = Array.from(section.querySelectorAll('.inference-wide, .inference-narrow'), layout => {
    const lid = layout.querySelector('.inference-logo').parentElement;
    const toLayout = layout.getScreenCTM().inverse().multiply(lid.parentElement.getScreenCTM());
    const wires = Array.from(layout.querySelectorAll('[data-chip-pin]'), path => {
      const original = path.getAttribute('d');
      const [x, y] = path.dataset.chipPin.split(' ').map(Number);
      const send = path.parentElement.id.endsWith('-send');
      // The chip end is the last line of a send path and the first point of a return path.
      const stem = send ? original.slice(0, original.lastIndexOf('L')) : original.slice(original.indexOf('L'));
      return {path, original, pin: new DOMPoint(x, y), send, stem};
    });
    return {lid, toLayout, wires, transform: null};
  });
  let frameId;

  function finish(event) {
    if (event.type === 'animationend' && event.animationName !== 'inference-return') return;
    cancelAnimationFrame(frameId);
    flashes.forEach(flash => flash.removeAttribute('d'));
    for (const {wires} of connections) {
      for (const {path, original} of wires) path.setAttribute('d', original);
    }
    section.classList.remove('is-opening');
    section.removeEventListener('animationend', finish);
    motion.removeEventListener('change', finish);
  }

  section.addEventListener('animationend', finish);
  motion.addEventListener('change', finish);
  section.classList.add('is-opening');

  const clock = section.querySelector('.inference-return').getAnimations()
    .find(animation => animation.animationName === 'inference-return');
  if (!clock) return;

  const tile = section.querySelector('#inference-cell-pattern');
  const grid = section.querySelector('.inference-mac-array');
  const pitch = tile.width.baseVal.value;
  const left = grid.x.baseVal.value;
  const top = grid.y.baseVal.value;
  const columns = grid.width.baseVal.value / pitch;
  const rows = grid.height.baseVal.value / pitch;
  const diagonals = Array.from({length: rows + columns - 1}, () => '');

  for (let row = 0; row < rows; row++) {
    for (let column = 0; column < columns; column++) {
      const x = left + column * pitch;
      const y = top + row * pitch;
      diagonals[row + column] += `M${x} ${y}h${pitch}v${pitch}h-${pitch}Z`;
    }
  }

  // Three successive input pairs follow each other through the array.
  const inputPairs = 3;
  const ticks = Array.from({length: diagonals.length + inputPairs - 1}, (_, tick) =>
    diagonals.slice(Math.max(0, tick - inputPairs + 1), tick + 1).join('')
  );
  const bursts = [[.20, .26], [.27, .33], [.445, .47], [.545, .57], [.645, .67], [.745, .77]];
  const duration = clock.effect.getTiming().duration;
  let drawn = '';

  function updateConnections() {
    for (const connection of connections) {
      const transform = getComputedStyle(connection.lid).transform;
      if (transform === connection.transform) continue;
      connection.transform = transform;
      const tilt = transform === 'none' ? new DOMMatrix() : new DOMMatrix(transform);
      for (const {path, pin, send, stem} of connection.wires) {
        const projected = pin.matrixTransform(tilt);
        const end = new DOMPoint(projected.x / projected.w, projected.y / projected.w)
          .matrixTransform(connection.toLayout);
        const position = `${end.x.toFixed(2)} ${end.y.toFixed(2)}`;
        path.setAttribute('d', send ? `${stem}L${position}` : `M${position}${stem}`);
      }
    }
  }

  function updateArray() {
    updateConnections();
    const progress = clock.currentTime / duration;
    const burst = bursts.find(([start, end]) => start <= progress && progress < end);
    let path = '';
    if (burst) {
      const [start, end] = burst;
      const tick = Math.floor((progress - start) / (end - start) * ticks.length);
      path = ticks[tick] ?? '';
    }
    if (path !== drawn) {
      flashes.forEach(flash => flash.setAttribute('d', path));
      drawn = path;
    }
    frameId = requestAnimationFrame(updateArray);
  }

  updateConnections();
  frameId = requestAnimationFrame(updateArray);
})();
