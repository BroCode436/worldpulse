/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{js,ts,jsx,tsx}'],
  theme: {
    extend: {
      colors: {
        void: '#04060A',
        obsidian: '#0A0E16',
        surface: '#111723',
        borderSubtle: 'rgba(255, 255, 255, 0.08)',
        accentCyan: '#22D3EE',
        accentBlue: '#3B82F6',
        accentAmber: '#F59E0B',
        accentRed: '#EF4444',
        accentEmerald: '#10B981',
      },
      fontFamily: {
        sans: ['Inter', '-apple-system', 'BlinkMacSystemFont', 'Segoe UI', 'Roboto', 'sans-serif'],
        mono: ['JetBrains Mono', 'ui-monospace', 'SFMono-Regular', 'Menlo', 'monospace'],
      },
    },
  },
  plugins: [],
}
