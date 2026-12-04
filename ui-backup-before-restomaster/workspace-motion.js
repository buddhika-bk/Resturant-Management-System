import {useLayoutEffect} from 'react';

const sections = [
  ':scope > :is(.page-intro, .card)',
  ':scope > .dashboard > :is(.page-intro, .welcome-banner, .table-card)',
  ':scope > .dashboard > :is(.metric-grid, .chart-grid) > .card',
  ':scope > .inventory-summary > .card',
  ':scope > .register-grid > .register-catalogue > :is(.search-field, .category-list, .product-grid)',
  ':scope > .register-grid > .cart',
  ':scope > .admin-page:not(:has(> [data-page-loading])) > .admin-heading',
  ':scope > .admin-page > .admin-card:not(.admin-empty)',
  ':scope > .admin-page > :is(.admin-grid, .admin-split, .admin-stack, .subscription-checkout-grid) > :is(.admin-card, .admin-metric)',
].join(', ');

const tabEntrance = {
  frames: [
    {opacity: .32, transform: 'translateY(11px)'},
    {opacity: 1, transform: 'none'},
  ],
  duration: 330,
  step: 46,
  maximumDelay: 420,
};

const dashboardEntrance = {
  frames: [
    {opacity: 0, visibility: 'hidden', transform: 'translateY(12px)'},
    {opacity: 1, visibility: 'visible', transform: 'none'},
  ],
  duration: 250,
  step: 250,
  maximumDelay: Infinity,
};

export function useWorkspaceEntrance(contentRef, route, covered) {
  useLayoutEffect(() => {
    const content = contentRef.current;
    const motion = window.matchMedia('screen and (prefers-reduced-motion: no-preference)');
    if (!content || covered || !motion.matches || !content.animate) return;

    const {frames, duration, step, maximumDelay} = route === 'overview' ? dashboardEntrance : tabEntrance;
    const shown = new WeakSet();
    const active = new Map();
    let frame = 0;
    let nextStart = 0;

    function reveal() {
      frame = 0;
      const now = performance.now();
      let delay = Math.max(0, nextStart - now);

      for (const section of content.querySelectorAll(sections)) {
        if (shown.has(section)) continue;
        shown.add(section);
        if (section.contains(document.activeElement)) continue;

        const animation = section.animate(frames, {
          duration, delay: Math.min(delay, maximumDelay), fill: 'backwards', easing: 'cubic-bezier(.2,.75,.24,1)',
        });
        active.set(section, animation);
        animation.onfinish = () => active.delete(section);
        delay += step;
      }

      nextStart = now + Math.min(delay, maximumDelay);
      if (!content.querySelector('[data-page-loading]')) observer.disconnect();
    }

    function schedule() {
      if (!frame) frame = requestAnimationFrame(reveal);
    }

    function finishFocusedSection(event) {
      for (const [section, animation] of active) {
        if (!section.contains(event.target)) continue;
        animation.cancel();
        active.delete(section);
      }
    }

    const observer = new MutationObserver(schedule);
    const stop = () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
      for (const animation of active.values()) animation.cancel();
      active.clear();
    };
    const preferenceChanged = event => { if (!event.matches) stop(); };

    observer.observe(content, {childList: true, subtree: true});
    content.addEventListener('focusin', finishFocusedSection);
    motion.addEventListener('change', preferenceChanged);
    schedule();
    return () => {
      stop();
      content.removeEventListener('focusin', finishFocusedSection);
      motion.removeEventListener('change', preferenceChanged);
    };
  }, [contentRef, route, covered]);
}
