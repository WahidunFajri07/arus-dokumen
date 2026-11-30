const editable = [
  'input:is(:not([type]),[type=text],[type=search],[type=number],[type=email],[type=password],[type=tel],[type=url]):not([readonly],[disabled],[inputmode=none])',
  'textarea:not([readonly],[disabled],[inputmode=none])',
  '[contenteditable]:not([contenteditable=false],[inputmode=none])',
].join(',');

export function keepMobileNavigationAtBottom(shell: HTMLDivElement | null) {
  if (!shell) return;
  const compact = window.matchMedia('(max-width: 800px)');
  const viewport = window.visualViewport;
  let width = window.innerWidth;
  let restingHeight = window.innerHeight;
  let keyboardOpen = false;

  const sync = () => {
    const layoutHeight = window.innerHeight;
    if (width !== window.innerWidth) {
      width = window.innerWidth;
      restingHeight = layoutHeight;
      keyboardOpen = false;
    }
    const focused = document.activeElement;
    const editing = compact.matches && shell.contains(focused) && !!focused?.closest(editable);
    const fullHeight = Math.max(restingHeight, layoutHeight);
    const visibleHeight = viewport?.height ? viewport.height * viewport.scale : layoutHeight;
    keyboardOpen = compact.matches && (editing || keyboardOpen) && fullHeight - visibleHeight >= 100;
    restingHeight = editing || keyboardOpen ? fullHeight : layoutHeight;

    // Keep the bar at its original bottom even as the layout viewport shrinks during the animation.
    shell.style.setProperty('--mobile-nav-offset', `${restingHeight - layoutHeight}px`);
    shell.toggleAttribute('data-keyboard-open', keyboardOpen);
  };
  const onBlur = () => queueMicrotask(() => { if (shell.isConnected) sync(); });

  sync();
  window.addEventListener('resize', sync);
  viewport?.addEventListener('resize', sync);
  shell.addEventListener('focusin', sync);
  shell.addEventListener('focusout', onBlur);
  return () => {
    window.removeEventListener('resize', sync);
    viewport?.removeEventListener('resize', sync);
    shell.removeEventListener('focusin', sync);
    shell.removeEventListener('focusout', onBlur);
  };
}
