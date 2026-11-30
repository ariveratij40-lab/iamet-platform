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

document.querySelectorAll('button[data-selector]').forEach(button=>button.addEventListener('click',()=>{
 const menu=document.querySelector(button.dataset.selector);
 if(menu){menu.classList.toggle('show-mobile-menu');menu.classList.toggle('open');button.setAttribute('aria-expanded',String(menu.classList.contains('open')));}
}));
