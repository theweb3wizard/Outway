// polyfill.js
import { install } from 'react-native-quick-crypto'
import { Buffer } from 'buffer'

install()

const runtime = globalThis
if (typeof runtime.Buffer === 'undefined') {
  runtime.Buffer = Buffer
}
