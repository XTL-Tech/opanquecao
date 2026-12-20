'use strict';
const slides=[
 {title:'MAIS QUE UMA PANQUECA,',closing:'É O PANQUECÃO',description:'Você merece o melhor. E sua família também.',image:'/img/cardapio/c02-p15.webp',alt:'Imagem ilustrativa da especialidade Panquetudo',category:'panquecas-salgadas',cta:'Explorar cardápio'},
 {title:'A felicidade tem sabor.',description:'Chocolate, frutas e sabores para transformar o fim da refeição.',image:'/img/cardapio/c03-p08.webp',alt:'Imagem ilustrativa de panqueca de chocolate e morango',category:'panquecas-doces',cta:'Conhecer as doces'},
 {title:'O sabor da família.',description:'Compartilhe sabores. Crie memórias. Tudo fica melhor em boa companhia.',image:'/img/cardapio/c06-p03.webp',alt:'Imagem ilustrativa de frango crocante e batatas fritas',category:'frango-frito-crocrante-no-pote',cta:'Ver porções'},
 {title:'Tem momentos que pedem Panquecão.',description:'Depois de um dia em Nova Hartz, descubra seu próximo sabor favorito.',image:'/img/cardapio/c01-p01.webp',alt:'Imagem ilustrativa de açaí Panquecão',category:'acai',cta:'Ver açaí'}
];
const hero=document.querySelector('.premium-hero');
const media=hero.querySelector('.premium-hero-media img');
const pause=document.getElementById('heroPause');
const motion=window.matchMedia('(prefers-reduced-motion: reduce)');
let index=0,timer=null,paused=motion.matches,hover=false,focus=false;
function stop(){if(timer!==null)clearTimeout(timer);timer=null;}
function schedule(){
 stop();
 if(!paused&&!hover&&!focus&&!document.hidden)
   timer=setTimeout(()=>{render(index+1);schedule();},6000);
}
function reflectPause(){
 pause.firstElementChild.textContent=paused?'▶':'Ⅱ';
 pause.setAttribute('aria-label',paused?'Retomar rotação':'Pausar rotação');
}
function render(next){
 index=(next+slides.length)%slides.length;
 const slide=slides[index];
 media.src=slide.image;media.alt=slide.alt;
 const title=document.getElementById('premiumTitle');
 if(slide.closing)title.replaceChildren(slide.title,document.createElement('br'),slide.closing);
 else title.textContent=slide.title;
 document.getElementById('premiumHeroText').textContent=slide.description;
 const cta=document.getElementById('premiumCta');
 cta.textContent=slide.cta+' ↓';cta.href='#'+slide.category;
 if(!motion.matches){
   media.animate?.([{opacity:.64},{opacity:1}],{duration:460});
   document.querySelector('.premium-hero-copy').animate?.([{opacity:.76},{opacity:1}],{duration:400});
 }
}
pause.addEventListener('click',()=>{paused=!paused;reflectPause();schedule();});
motion.addEventListener('change',e=>{paused=e.matches;reflectPause();schedule();});
hero.addEventListener('mouseenter',()=>{hover=true;stop();});
hero.addEventListener('mouseleave',()=>{hover=false;schedule();});
hero.addEventListener('focusin',()=>{focus=true;stop();});
hero.addEventListener('focusout',e=>{if(!hero.contains(e.relatedTarget)){focus=false;schedule();}});
let gesture;
media.addEventListener('touchstart',event=>{
 const t=event.touches[0];gesture=event.touches.length===1?{x:t.clientX,y:t.clientY}:null;
},{passive:true});
media.addEventListener('touchcancel',()=>{gesture=null;},{passive:true});
media.addEventListener('touchend',event=>{
 const t=event.changedTouches[0], start=gesture;gesture=null;
 if(!start||!t)return;
 const dx=t.clientX-start.x,dy=t.clientY-start.y;
 if(Math.abs(dx)>48&&Math.abs(dx)>1.5*Math.abs(dy)){render(index+(dx<0?1:-1));schedule();}
},{passive:true});
document.addEventListener('visibilitychange',schedule);
reflectPause();schedule();
