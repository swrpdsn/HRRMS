import type { Config } from 'tailwindcss';

export default {
  content: ['./app/**/*.{ts,tsx}', './components/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        ink: '#10202B',
        muted: '#5B6B72',
        ground: '#F2F4F3',
        surface: '#FFFFFF',
        line: '#D3DAD9',
        harbour: '#2C6E8F',
        oxide: '#B8531F',
        deepsea: '#1F6B5A',
      },
      fontFamily: {
        sans: ['var(--font-ui)', 'system-ui', 'sans-serif'],
        mono: ['var(--font-data)', 'ui-monospace', 'monospace'],
      },
    },
  },
  plugins: [],
} satisfies Config;
