const dwellMs = 450;
const slowSpeed = 140;
const fastSpeed = 900;

export function setupEdgeScroll(scroller) {
  let direction = 0;
  let dwellUntil = 0;
  let previousFrame = 0;
  let frame = 0;
  let speed = 0;
  let distance = 0;

  function paused() {
    return scroller.hidden || document.hidden || Boolean(document.querySelector('dialog[open], [popover]:popover-open'));
  }

  function canScroll(way) {
    return way < 0 ? scroller.scrollTop > 0
      : scroller.scrollTop + scroller.clientHeight < scroller.scrollHeight - 1;
  }

  function stop() {
    if (!direction) return;
    cancelAnimationFrame(frame);
    direction = 0;
    distance = 0;
    delete scroller.dataset.edgeScroll;
  }

  function scroll(now) {
    if (paused() || !canScroll(direction)) {
      stop();
      return;
    }
    if (now >= dwellUntil) {
      const elapsed = Math.min(32, now - Math.max(previousFrame,dwellUntil));
      distance += speed * elapsed / 1000;
      const pixels = Math.floor(distance);
      if (pixels) {
        scroller.scrollBy({top:direction * pixels,behavior:'instant'});
        distance -= pixels;
      }
    }
    previousFrame = now;
    if (canScroll(direction)) frame = requestAnimationFrame(scroll);
    else stop();
  }

  window.addEventListener('pointermove',event => {
    if (event.pointerType !== 'mouse' || event.buttons || paused()) {
      stop();
      return;
    }
    const {innerWidth:width,innerHeight:height} = window;
    const edge = height / 5;
    const {clientX:x,clientY:y} = event;
    let next = 0;
    if (x >= 0 && x < width && y >= 0 && y < height) {
      if (y < edge) next = -1;
      else if (y >= height - edge) next = 1;
    }
    if (next) {
      const depth = 1 - (next < 0 ? y : height - y) / edge;
      speed = slowSpeed + (fastSpeed - slowSpeed) * depth ** 2;
    }
    if (next === direction) return;
    stop();
    if (!next || !canScroll(next)) return;
    direction = next;
    previousFrame = performance.now();
    dwellUntil = previousFrame + dwellMs;
    scroller.dataset.edgeScroll = next < 0 ? 'up' : 'down';
    frame = requestAnimationFrame(scroll);
  },true);

  window.addEventListener('pointerout',event => {
    if (!event.relatedTarget) stop();
  },true);
  for (const event of ['pointerdown','pointercancel','keydown','wheel','blur','resize']) {
    window.addEventListener(event,stop,true);
  }
  document.addEventListener('visibilitychange',stop);
  new MutationObserver(() => {
    if (direction && paused()) stop();
  }).observe(document.body,{subtree:true,attributes:true,attributeFilter:['open','hidden']});
}
