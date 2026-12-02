/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        ink: '#0b0e11',
        panel: '#10151c',
        panel2: '#151b24',
        line: '#1f2833',
        line2: '#2a3644',
        txt: '#e6edf3',
        mut: '#8b98a9',
        dim: '#5c6b7d',
        up: '#0ecb81',
        down: '#f6465d',
        gold: '#f0b90b',
        teal: '#2ebd85',
      },
      fontFamily: {
        sans: ['Inter', 'system-ui', '-apple-system', 'Segoe UI', 'Roboto', 'sans-serif'],
        mono: ['JetBrains Mono', 'ui-monospace', 'SFMono-Regular', 'Menlo', 'monospace'],
      },
    },
  },
  plugins: [],
}
