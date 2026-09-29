/* Replay each finite circuit demonstration on hover, keyboard focus, or tap. */
(() => {
  const motion = window.matchMedia('(prefers-reduced-motion: reduce)');
  const cards = document.querySelectorAll('.subteam-card');

  cards.forEach(card => {
    const button = card.querySelector('.subteam-demo');
    const demonstrate = () => {
      card.classList.remove('is-demonstrating');
      if (motion.matches || document.documentElement.classList.contains('effects-paused')) return;
      // Restart only this card's finite animation on repeat activation.
      void card.offsetWidth;
      card.classList.add('is-demonstrating');
    };
    card.addEventListener('pointerenter', event => {
      if (event.pointerType !== 'touch') demonstrate();
    });
    button.addEventListener('focus', demonstrate);
    button.addEventListener('click', demonstrate);
  });
})();
