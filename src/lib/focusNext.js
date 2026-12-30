// For a button that goes away once pressed: the keyboard carries on from
// `find()` instead of the top of the page. Only when nothing else took it.
export function focusNext(find) {
  requestAnimationFrame(() => {
    const now = document.activeElement
    if (!now || now === document.body) find()?.focus({ preventScroll: true })
  })
}
