/**
 * Files embedded in the page itself, rather than fetched.
 *
 * `save_brain()` writes one self-contained HTML: every data file, and the web
 * worker, are base64'd into `<script type='text/plain' data-for='#<key>'>`
 * blocks, split into partitions so no single text node gets unwieldy. A page
 * like that is usually opened from disk, where its origin is opaque and nothing
 * can be fetched, so `#`-prefixed "URLs" are read from the document instead.
 *
 * The files of a viewer document dropped on a viewer (`ViewerApp.openDocument`)
 * are read the same way, by key, but from memory: each document gets a key
 * folder of its own, `#threebrain-drop-<n>/`, so its files never shadow the
 * page's blocks, and the folder is let go as a whole.
 *
 * Nothing here assumes a document: both bundles import this module, and the
 * worker bundle has no DOM.
 */

// key -> Blob, the blocks held in memory; main thread only
const memoryBlocks = new Map();
let folderCount = 0;

/** A key folder no block uses yet, `#threebrain-drop-<n>/`. */
function newEmbeddedFolder() {
  folderCount++;
  return `#threebrain-drop-${ folderCount }/`;
}

/** Holds `blob` in memory under `key`, which is then read before the page. */
function registerEmbeddedBlob( key, blob ) {
  memoryBlocks.set( key, blob );
}

/** Lets go of every block held in memory under the key folder `folder`. */
function forgetEmbeddedBlobs( folder ) {
  for( let key of [ ...memoryBlocks.keys() ] ) {
    if( key.startsWith( folder ) ) { memoryBlocks.delete( key ); }
  }
}

// `root`: the document to look in, this page's by default
function embeddedBlockElements( key, root ) {
  const $root = root ?? ( typeof document === "undefined" ? null : document );
  if( !$root ) { return []; }
  return $root.querySelectorAll(`script[data-for='${ key }']`);
}

function hasEmbeddedBlock( key ) {
  return memoryBlocks.has( key ) || embeddedBlockElements( key ).length > 0;
}

/**
 * Whether the payload should be handed over as text rather than bytes. Text is
 * re-encoded as UTF-8 by `Blob`, which is right for JSON and CSV and wrong for
 * anything binary, so callers that know better pass `binary`.
 */
function isPlainTextPayload( key, mimeType ) {
  if( !mimeType || mimeType.length === 0 ) { return false; }
  const type = mimeType.toLowerCase();
  const name = key.toLowerCase();
  return type.endsWith("json") || type.endsWith("csv") || type.endsWith("txt") ||
         type.endsWith("text") || type.endsWith("plain") || type.endsWith("tsv") ||
         name.endsWith("json") || name.endsWith("csv") ||
         name.endsWith("tsv") || name.endsWith("txt");
}

/**
 * Reads an embedded block back into a `Blob`, or returns `null` when there is
 * no such block. A block held in memory comes first, as it is.
 *
 * @param key - the `data-for` attribute, including its leading `#`
 * @param mimeType - overrides the block's own `data-type`
 * @param binary - forces the byte-exact path, whatever the MIME type says
 * @param root - reads the blocks of this document (a page parsed with
 *   `DOMParser`) instead, and none held in memory
 */
function decodeEmbeddedBlob( key, { mimeType, binary = false, root } = {} ) {
  if( !root && memoryBlocks.has( key ) ) {
    const blob = memoryBlocks.get( key );
    return mimeType ? new Blob( [ blob ], { type : mimeType } ) : blob;
  }
  const elements = embeddedBlockElements( key, root );
  if( elements.length === 0 ) { return null; }

  const blockType = elements[0].getAttribute("data-type");
  const type = mimeType ?? blockType;
  const plainText = binary ? false : isPlainTextPayload( key, blockType );

  const dataArrays = [];
  elements.forEach( el => {
    const currentPartition = parseInt( el.getAttribute("data-partition") );
    const parsedBase64 = atob( el.innerHTML.trim() );
    if( plainText ) {
      dataArrays[ currentPartition ] = parsedBase64;
    } else {
      // `atob` gives one character per byte; copy them out as bytes so nothing
      // is re-encoded on the way into the Blob
      const partitionSize = parseInt( el.getAttribute("data-parition-size") );
      const byteArray = new Uint8Array( partitionSize );
      for( let index = 0; index < partitionSize; index++ ) {
        byteArray[ index ] = parsedBase64.charCodeAt( index );
      }
      dataArrays[ currentPartition ] = byteArray;
    }
  });

  return new Blob( dataArrays, { type : type } );
}

export {
  hasEmbeddedBlock, decodeEmbeddedBlob,
  newEmbeddedFolder, registerEmbeddedBlob, forgetEmbeddedBlobs,
};
