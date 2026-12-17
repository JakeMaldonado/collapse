<script setup lang="ts">
defineProps<{ step: number }>()
const labels = ['This Mac', 'Library', 'Offline maps', 'Assistant', 'Review', 'Finish']
const trees = Array.from({length: 64}, (_, i) => {
  const x = i * 5
  const h = 10 + Math.abs(Math.sin(i * 17)) * 42
  const y = 223 - Math.abs(142 - x) * .21
  return 'translate(' + x + ' ' + y + ') scale(' + h / 50 + ')'
})
</script>

<template>
  <aside>
    <div class="brand">
      <svg viewBox="0 0 40 40" aria-hidden="true" width="37" height="37">
        <circle cx="20" cy="20" r="18.5" stroke="#f2b463" stroke-width="1.4" fill="none"/>
        <path fill="#f2b463" d="M20 3l4 13 10 4-10 3-4 14-4-14-10-3 10-4z"/>
        <path fill="#102a28" d="M20 9v11l-3-3zm0 11 3 3-3 8z"/>
      </svg>
      Collapse
    </div>
    <ol aria-label="Setup steps">
      <li v-for="(label, i) in labels" :key="label" :aria-current="i === step ? 'step' : undefined" :class="{ done: i < step }">
        <span aria-hidden="true">{{ i < step ? '✓' : i+1 }}</span>{{ label }}
      </li>
    </ol>
    <svg class="valley" viewBox="0 0 300 250" preserveAspectRatio="xMidYMax slice" aria-hidden="true">
      <defs>
        <linearGradient id="setup-sky" x2="0" y2="1">
          <stop stop-color="#102a28"/><stop offset=".36" stop-color="#41706b"/>
          <stop offset=".69" stop-color="#eda76a"/><stop offset="1" stop-color="#ffa560"/>
        </linearGradient>
        <path id="setup-fir" d="M0 -50l-5 21 3-2-5 15 3-2-5 18h18l-5-18 3 2-5-15 3 2z"/>
      </defs>
      <path fill="url(#setup-sky)" d="M0 0h300v250H0z"/>
      <circle cx="186" cy="130" r="48" fill="#ffe49d" opacity=".18"/>
      <circle cx="186" cy="130" r="38" fill="#ffe39e"/>
      <path fill="#f9d199" d="M75 116l45-5 68 5zM183 106l45-5 51 5z"/>
      <path fill="#916e5b" d="M0 144l51-35 27 21 53-18 27 19 30 9 53-28 59 37v50H0Z"/>
      <path fill="#485758" d="M0 110l25 16 58-48 26 32 12 4 31 35 30 5 27-21 12-5 29-31 50 45v92H0Z"/>
      <path fill="#ffdb9c" d="M25 126l58-48-9 27-3-7-18 19 4-11zm58-48 26 32 12 4 16 18-33-17-4 6zM209 133l12-5 29-31-5 21-4-4-13 16 2-6zm41-36 50 45-35-20-3 6z"/>
      <path fill="#285053" d="M0 122l86 32 19-5 57 22 32-10 47-23 12 7 47-32v137H0Z"/>
      <path fill="#163e3c" d="M0 143l125 38 56 7 83-27 36-4v93H0Z"/>
      <path fill="#efb87a" d="M145 185q64 2 7 12t16 34l3-6q-55-18-10-26t-16-14"/>
      <g fill="#092423">
        <use v-for="x in trees" :key="x" href="#setup-fir" :transform="x"/>
        <path d="M0 188l145 30 155-33v65H0z"/>
        <use href="#setup-fir" transform="translate(29 219) scale(2.25)"/>
        <use href="#setup-fir" transform="translate(57 217) scale(1.62)"/>
        <use href="#setup-fir" transform="translate(277 206) scale(1.82)"/>
      </g>
      <path d="M129 80q7 0 10 6 2-7 9-7m-5-10q4 0 6 4 2-4 6-4" fill="none" stroke="#173b39" stroke-width="2"/>
    </svg>
  </aside>
</template>

<style scoped>
aside { position:relative; display:flex; flex-direction:column; background:#102a28; color:#b4ccc4; padding:clamp(22px,4vh,36px) 11%; }
.brand {display:flex; align-items:center; gap:11px; font:28px/1 var(--display); letter-spacing:-.04em; color:#fff5de;}
ol {margin:clamp(21px,5.2vh,54px) 0 0 6px; padding:0; list-style:none; display:grid; gap:clamp(12px,2.4vh,24px);}
li {display:flex; align-items:center; gap:14px; font-size:15px; font-weight:550; position:relative;}
li + li::before {content:""; position:absolute; left:13px; bottom:100%; height:clamp(12px,2.4vh,24px); width:1px; background:#44635c;}
li span {width:27px; height:27px; display:grid; place-items:center; font:13px var(--mono); border-radius:50%; border:1px solid #58756d;}
li[aria-current] {color:#ffda9c;}
li[aria-current] span {color:#102a28; background:#ffcc80; border-color:#ffcc80; font-weight:700;}
.done span {background:#284b43; color:#a7ebc8; border-color:transparent;}
.valley {margin:auto -14.2% calc(clamp(22px,4vh,36px) * -1); width:128.4%; height:auto; max-height:36%; flex-shrink:0; mask-image:linear-gradient(transparent,#000 24%);}
@media(max-height:650px){ol{margin-top:20px} .valley{max-height:32%}}
</style>
