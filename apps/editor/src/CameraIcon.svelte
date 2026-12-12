<script lang="ts">
  let { size = 16 }: { size?: number } = $props();
</script>

<svg
  width={size}
  height={size}
  viewBox="0 0 20 20"
  fill="none"
  stroke="currentColor"
  stroke-width="1.6"
  stroke-linejoin="round"
  aria-hidden="true"
>
  <rect x="1.8" y="5" width="11" height="10" rx="1.6" /><path d="M13 8l5-3v10l-5-3z" />
</svg>
