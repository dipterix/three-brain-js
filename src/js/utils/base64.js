/**
 * Bytes as base64 and back, for files carried as text: the blocks of a saved
 * page (`core/EmbeddedData.js`), the viewer's JSON document, a NiiVue
 * document, and the files a remote driver sends. The browser's own
 * `Uint8Array.fromBase64` and `toBase64` where it has them.
 */

// bytes per `String.fromCharCode` call, well below any engine's argument limit
const CHARACTER_CHUNK = 8192;

/**
 * The bytes a base64 string holds.
 * @param {string} base64
 * @returns {Uint8Array}
 */
function base64ToBytes( base64 ) {
  if( typeof Uint8Array.fromBase64 === "function" ) {
    return Uint8Array.fromBase64( base64 );
  }
  // `atob` gives one character per byte; copy them out as bytes
  const binary = atob( base64 );
  const bytes = new Uint8Array( binary.length );
  for( let index = 0; index < binary.length; index++ ) {
    bytes[ index ] = binary.charCodeAt( index );
  }
  return bytes;
}

/**
 * The base64 of some bytes.
 * @param {Uint8Array} bytes
 * @returns {string}
 */
function bytesToBase64( bytes ) {
  if( typeof bytes.toBase64 === "function" ) {
    return bytes.toBase64();
  }
  let binary = "";
  for( let start = 0; start < bytes.length; start += CHARACTER_CHUNK ) {
    binary += String.fromCharCode.apply( null, bytes.subarray( start, start + CHARACTER_CHUNK ) );
  }
  return btoa( binary );
}

export { base64ToBytes, bytesToBase64 };
