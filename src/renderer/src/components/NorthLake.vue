<script setup lang="ts">
// Deterministic relief and tree lines, drawn locally at every display scale.
function shore(start: number, span: number, depth: number, spacing: number, height: number) {
  return Array.from({ length: Math.ceil(span / spacing) }, (_, i) => {
    const x = start + i * spacing
    const jitter = Math.abs(Math.sin(x * 31.713))
    const y = 201 - depth * Math.pow(i * spacing / span, 1.5)
    const h = height * (0.25 + 0.75 * jitter) * (0.15 + i * spacing / span)
    return 'M' + x + ' ' + y + 'l' + h * 0.17 + ' ' + -h + 'l' + h * 0.19 + ' ' + h + 'v' + (205 - y) + 'h-' + (spacing + h * 0.36) + 'V' + y + 'Z'
  }).join(' ')
}
const glimmer = Array.from({ length: 80 }, (_, i) => {
  const x = 732 + Math.sin(i * 1.8) * (23 + i * 0.86)
  return 'M' + x + ' ' + (204 + 1.15 * i) + 'h' + (5 + 28 * Math.abs(Math.cos(i)))
}).join(' ')
</script>

<template>
  <svg viewBox="0 0 1040 286" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
    <defs>
      <linearGradient id="sky" x2="0" y2="1">
        <stop stop-color="#466c71"/><stop offset=".38" stop-color="#e7b17e"/><stop offset=".7" stop-color="#ffce83"/>
      </linearGradient>
      <linearGradient id="lake" x2="0" y2="1">
        <stop stop-color="#e8b577"/><stop offset=".35" stop-color="#67867a"/><stop offset="1" stop-color="#275360"/>
      </linearGradient>
      <linearGradient id="veil">
        <stop stop-color="#102f2d"/><stop offset=".26" stop-color="#102f2d" stop-opacity=".96"/>
        <stop offset=".56" stop-color="#102f2d" stop-opacity="0"/>
      </linearGradient>
      <filter id="grain"><feTurbulence type="fractalNoise" baseFrequency=".68" numOctaves="3" stitchTiles="stitch"/></filter>
      <path id="fir" d="M0 0l-4 26 3-2-7 19 5-3-8 19 7-3-10 23 8-4-11 22 9-4-12 21 17-6-1 28h7l-1-28 18 6-12-23 8 5-11-23 8 5-10-23 7 3-8-20 6 4-7-20 3 2Z"/>
    </defs>
    <path fill="url(#sky)" d="M0 0h1040v286H0z"/>
    <circle cx="743" cy="112" r="60" fill="#ffdf9f" opacity=".25"/>
    <circle cx="743" cy="112" r="51" fill="#ffedb1"/>
    <path fill="#ffe0a0" opacity=".5" d="M490 81l107-3 26-4 105 6zM741 100l57-3 25-5 130 6zM650 54l19-6 57 6z"/>
    <path fill="#ab7862" d="M260 184l164-65 62-40 91 62 89-37 30 29 22-10 26 18 71-24 33-25 109 59 83-48v102H260Z"/>
    <path fill="#716860" d="M361 193l75-56 49-14 25-24 30-8 47-45 17 21 13 4 36 48 41 30 43 8 23-8 40-10 35-30 27-8 32-39 34 34 11-4 44 42 56-18v91H361Z"/>
    <path fill="#ffda9c" d="M506 104l81-58-18 37-14 6-18 25 6-19-18 12zm81-58 17 21 13 4 23 32-33-19-6 5zm247 64 28-9 32-39-6 29-7-3-19 28 1-11zm60-48 34 34 11-4 21 21-28-12-11 12z"/>
    <path fill="#365a58" d="M304 132l125 14 69-19 34 6 32-4 52 14 55 19 43 7 34-4 99-29 40 1 109-53 44-14v134H304Z"/>
    <path fill="#264744" d="M321 110l132-23 135 78 105 26 84 3 128-45 76-41 59-3v101H321Z"/>
    <path fill="#183b36" :d="shore(783,260,79,2,31)"/>
    <path fill="#143832" transform="translate(1330 0) scale(-1 1)" :d="shore(593,540,126,2,37)"/>
    <path fill="url(#lake)" d="M0 203h1040v83H0Z"/>
    <path stroke="#ffe2a0" stroke-width="1.4" opacity=".7" :d="glimmer"/>
    <path fill="#102f2d" d="M360 185l161 10 82 17 76 8-84 3-111 12-117 45zm680 3-101 12-40 11-78 5 71 5 70 12 78-1Z"/>
    <path fill="#0b2727" d="M0 198l402-17 88 20 68 35 126 26-43 12 82 12H0zm802 88 82-21-26-2 73-13 44-30 65-4v70Z"/>
    <g fill="#0b2727">
      <use v-for="(scale,i) in [1.6,1.14,.73,1.32,.96,.52,.69,.37,.3]" :key="i" href="#fir" :transform="'translate('+(366+i*25)+' '+(201+i*5-129*scale)+') scale('+scale+')'"/>
      <use v-for="(scale,i) in [.44,.35,.76,.53,.85,1.14,1.38,.77,1.8,1.3]" :key="'r'+i" href="#fir" :transform="'translate('+(887+i*17)+' '+(265-i*4-127*scale)+') scale('+scale+')'"/>
    </g>
    <path d="M789 62q5-2 10 4 2-7 10-7m-37 15q6 0 7 4 2-5 7-6m40-35q5 1 7 4 2-6 8-6" stroke="#293e38" stroke-width="2" fill="none"/>
    <path fill="url(#veil)" d="M0 0h1040v286H0Z"/>
    <rect width="100%" height="100%" opacity=".11" filter="url(#grain)" style="mix-blend-mode:soft-light"/>
  </svg>
</template>
