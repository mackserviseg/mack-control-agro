/** Regenerar tailwind.css después de usar clases nuevas:
 *  npx tailwindcss@3.4.17 -i tailwind.input.css -o tailwind.css --minify
 */
module.exports = {
  content: ['./*.html', './*.js', '!./tailwind.config.js', '!./prueba.html'],
  darkMode: 'class',
  theme: {
    extend: {
      fontFamily: {
        sans: ['Inter', 'sans-serif'],
        display: ['Space Grotesk', 'sans-serif']
      },
      colors: {
        obsidian: '#0B0E14',
        surface: '#151A23',
        klein: '#0047AB',
        navy: '#0A192F',
        ducati: '#E60000'
      }
    }
  }
};
