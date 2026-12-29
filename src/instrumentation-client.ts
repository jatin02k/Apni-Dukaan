// Some browser extensions stamp form controls before React attaches to the
// server HTML. Remove just that extra marker during development startup so
// React can still report real attribute, text and accessibility mismatches.
if (process.env.NODE_ENV === "development") {
  const marker = "fdprocessedid";
  const selector = `:is(button, input, select, textarea)[${marker}]`;
  const cleaned = new WeakSet<Element>();
  function clean(control: Element) {
    if (cleaned.has(control) || !control.matches(selector)) return;
    cleaned.add(control);
    control.removeAttribute(marker);
  }
  document.querySelectorAll(selector).forEach(clean);

  // The owner workspace can stream in after this module runs. Watch only
  // this marker, once per control, and only during the initial page load.
  if (document.readyState !== "complete") {
    const observer = new MutationObserver((changes) => {
      for (const { target } of changes) {
        if (target instanceof Element) clean(target);
      }
    });
    observer.observe(document, { subtree: true, attributeFilter: [marker] });
    window.addEventListener("load", () => observer.disconnect(), { once: true });
  }
}

export {};
