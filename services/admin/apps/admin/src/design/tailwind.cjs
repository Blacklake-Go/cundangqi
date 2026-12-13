const path = require('node:path')
module.exports = {
  ...require('./theme.json'),
  content: [path.join(__dirname, '../**/*.{ts,tsx}'), path.join(__dirname, 'pages.json')],
  plugins: [require('@tailwindcss/forms')],
}
