<template>
  <!-- Keep the silhouette in sync with build/icon.svg. Flat fills stay clear at sidebar size. -->
  <svg viewBox="0 0 100 100" aria-hidden="true" width="40" height="40">
    <circle fill="#ffcb78" cx="54" cy="21" r="14"/>
    <path fill="#fff1cd" d="M3 47 27 13 47 44V60Q29 50 3 47Z"/>
    <path fill="#6bc4a8" d="M27 13 47 44V60Q38 55 27 51.75L32 38 24 40Z"/>
    <path fill="#fff1cd" d="M53 48 77 26 97 47Q71 50 53 60Z"/>
    <path fill="#6bc4a8" d="M77 26 97 47Q84 48.5 73 51.75L81 42 75 42Z"/>
    <path fill="#87d3b5" d="M3 54Q30 57 47 68V82Q30 71 3 68Z M97 54Q70 57 53 68V82Q70 71 97 68Z"/>
    <path fill="#ffcb78" d="M3 75Q30 78 47 90L50 92 53 90Q70 78 97 75V81Q70 84 53 96H47Q30 84 3 81Z"/>
  </svg>
</template>

<style scoped>
svg { display: block; flex: none; }
</style>
