import betterCSR from '../vite.js'
import { content } from './content.js'

export default {
  plugins: [
    betterCSR({
      mode: process.env.AQ_MODE ?? 'analyze',
      rendering: {
        ...content,
        public: true,
        inlineStyles: true,
        mode: process.env.AQ_RENDER ?? 'shell',
      },
    }),
  ],
}
