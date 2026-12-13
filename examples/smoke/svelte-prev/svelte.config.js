import { vitePreprocess } from '@sveltejs/vite-plugin-svelte';

// Svelte 4 needs a preprocessor for `<script lang="ts">`.
export default { preprocess: vitePreprocess() };
