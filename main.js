document.addEventListener('DOMContentLoaded', () => {
  const cards = document.querySelectorAll('.alat-card');
  cards.forEach((c, i) => {
    c.style.opacity = 0;
    c.style.transform = 'translateY(12px)';
    setTimeout(() => {
      c.style.transition = 'opacity .4s ease, transform .4s ease';
      c.style.opacity = 1;
      c.style.transform = 'translateY(0)';
    }, 80 * i);
  });
});