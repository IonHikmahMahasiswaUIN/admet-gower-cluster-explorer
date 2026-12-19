/* GowerLab — animasi float card: parallax scroll */
(() => {
  "use strict";

  const reduceMotion = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const floatCards = Array.from(document.querySelectorAll(".float-card[data-parallax]"));
  if (reduceMotion || !floatCards.length) return;

  let parallaxRaf = 0;
  const updateFloatParallax = () => {
    parallaxRaf = 0;
    const y = window.scrollY || document.documentElement.scrollTop || 0;
    floatCards.forEach((card, index) => {
      const factor = index === 0 ? -0.12 : -0.08;
      card.style.transform = `translate3d(0, ${y * factor}px, 0)`;
    });
  };
  const requestFloatParallax = () => {
    if (parallaxRaf) return;
    parallaxRaf = requestAnimationFrame(updateFloatParallax);
  };
  window.addEventListener("scroll", requestFloatParallax, { passive: true });
  window.addEventListener("resize", requestFloatParallax);
  requestFloatParallax();
})();
