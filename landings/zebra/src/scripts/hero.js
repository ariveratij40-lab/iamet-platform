const portada = document.querySelector('video[data-video-src]');
if (portada && !matchMedia('(prefers-reduced-motion: reduce)').matches && !navigator.connection?.saveData) {
  const iniciarVideo = () => {
    const observador = new IntersectionObserver(([entrada]) => {
      if (!entrada.isIntersecting) { portada.pause(); return; }
      if (!portada.src) portada.src = portada.dataset.videoSrc;
      portada.play().catch(() => {});
    });
    observador.observe(portada);
  };
  if (document.readyState === 'complete') iniciarVideo();
  else window.addEventListener('load', iniciarVideo, {once:true});
}

