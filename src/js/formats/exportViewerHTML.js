import { asArray } from '../utils/asArray.js';
import { bytesToBase64 } from '../utils/base64.js';
import { decodeEmbeddedBlob } from '../core/EmbeddedData.js';
import { parsePasskey } from '../drivers/WebSocketDriver.js';

/**
 * "Download Viewer (HTML)": the viewer as one HTML file that opens anywhere,
 * from disk too. The page holds this bundle, the worker, the scene files the
 * viewer started from, the files dropped on it since, and a viewer document
 * (`core/ViewerDocument.js`) that lists them and holds how the viewer looked.
 * The page starts the viewer from its document by itself, without htmlwidgets.
 *
 * Files go in as `<script type='text/plain' data-for='#<key>'>` blocks, the
 * form `EmbeddedData.js` reads (and R's `save_brain()` writes): base64, split
 * into partitions. The scene files are keyed under `cache_folder = "#"`,
 * whichever folder the viewer read them from.
 *
 * Tags are written by the browser (`outerHTML`): `save_brain()` puts this
 * bundle inside a `<script>` element as it is, so the bundle must not hold the
 * text of a script tag.
 *
 * "Download Viewer (JSON)" (`exportViewerJSON`) writes the same document as a
 * JSON file, each file inline.
 */

// The `<script>` element running this bundle, while it runs: the saved page
// carries a copy of it. None in the worker bundle, which has no document.
const bundleScript = typeof document !== "undefined" ? document.currentScript : null;

// bytes per block, as `save_brain()` splits files
const PARTITION_SIZE = 48473;
const WORKER_KEY = "#threebrain-worker.js";
// bytes per base64 piece of a file inline in JSON: a multiple of 3, so the
// pieces join into one base64 string
const JSON_CHUNK = 49152;
// bytes of a file the HTML export holds at a time (128 blocks), and the JSON
// export (128 pieces, still a multiple of 3)
const WINDOW_SIZE = 128 * PARTITION_SIZE;
const JSON_WINDOW = 128 * JSON_CHUNK;

/**
 * The viewer's document, with the bytes that go with it: the scene files the
 * viewer started from, and the files dropped on it since.
 * @param {ViewerApp} app - the viewer
 * @param {object} [options]
 * @param {function} [options.onProgress] - called with a message and a
 *   percentage as the work goes on
 * @param {boolean} [options.worker] - whether the document's place carries
 *   the worker: `settings.worker_script` is then its block key, else null
 * @returns {Promise<{ title: string, doc: object, blocks: object[],
 *   config: object, workerBlob: Blob }>} `doc` and `blocks` as
 *   `ViewerDocument.serialize` gives them; `config` is the scene configuration
 *   (the file `data_filename`), parsed; `workerBlob` is null unless asked for
 */
async function collectViewerDocument( app, { onProgress = () => {}, worker = true } = {} ) {
  const bootstrapData = app.bootstrapData;
  if( !bootstrapData || !bootstrapData.settings ) {
    throw new Error( "the viewer has no scene to save yet" );
  }
  const cacheFolder = bootstrapData.settings.cache_folder ?? "";

  // ---- The dropped files, kept as the `File`s they were
  // (`ViewerDocument.recordDrop`). One that changed or moved on disk since no
  // longer reads, and the save stops before it writes anything.
  const unreadable = [];
  for( let layer of app.viewerDocument.layers ) {
    try {
      await layer.blob.slice( 0, 1 ).arrayBuffer();
    } catch (e) {
      unreadable.push( layer.name );
    }
  }
  if( unreadable.length ) {
    const one = unreadable.length === 1;
    throw new Error( `${ unreadable.join( ", " ) } changed or moved on disk after ` +
      `${ one ? "it was" : "they were" } dropped; drop ${ one ? "it" : "them" } again, then save` );
  }

  // a file the way the viewer read it: embedded in this page, or fetched
  const readFile = async ( path ) => {
    if( path.startsWith( "#" ) ) {
      return decodeEmbeddedBlob( path, { binary : true } );
    }
    const response = await fetch( new URL( path, document.baseURI ) );
    return response.ok ? await response.blob() : null;
  };

  // ---- The scene the page started from: its configuration, and every file
  // its groups name, as `ViewerCanvas.add_group` reads them
  onProgress( "Reading the scene files...", 5 );
  const configBlob = await readFile( cacheFolder + bootstrapData.data_filename );
  if( !configBlob ) {
    throw new Error( `cannot read the scene configuration ${ bootstrapData.data_filename }` );
  }
  const files = [ { path : bootstrapData.data_filename, blob : configBlob } ];
  const config = JSON.parse( await configBlob.text() );
  const paths = new Set([ bootstrapData.data_filename ]);
  for( let g of asArray( config.groups ) ) {
    for( let nm of asArray( g.cached_items ) ) {
      const fileName = g.group_data?.[ nm ]?.file_name;
      if( typeof fileName !== "string" ) { continue; }
      // the path the viewer read, and the same path without the data folder
      const source = ( cacheFolder + g.cache_name + "/" + fileName ).replaceAll( /[\\\/]+/g, "/" );
      const path = ( g.cache_name + "/" + fileName ).replaceAll( /[\\\/]+/g, "/" );
      if( paths.has( path ) ) { continue; }
      paths.add( path );
      let blob = null;
      try { blob = await readFile( source ); } catch (e) {}
      if( blob ) {
        files.push({ path, blob });
      } else {
        // the viewer went on without it too
        console.warn( `[exportViewerHTML] Cannot read ${ source }; the saved viewer will not have it.` );
      }
    }
  }

  // ---- The worker; without one, the saved viewer works on the main thread
  let workerBlob = null;
  const workerScript = bootstrapData.settings.worker_script;
  if( worker && typeof workerScript === "string" && workerScript !== "" ) {
    try { workerBlob = await readFile( workerScript ); } catch (e) {}
  }

  // ---- A small picture of the main view (NiiVue's preview). The viewer draws
  // only when something changes, so it is asked for one frame; none when the
  // page is hidden and nothing draws in time.
  onProgress( "Taking a preview picture...", 15 );
  let preview = "";
  try {
    const request = {};
    app.$wrapper.dispatchEvent( new CustomEvent( "viewerApp.captureOnce", { detail : request } ) );
    const deadline = performance.now() + 2000;
    while( typeof request.dataURI !== "string" && performance.now() < deadline ) {
      await new Promise(( resolve ) => setTimeout( resolve, 30 ));
    }
    if( typeof request.dataURI === "string" ) {
      const image = new Image();
      image.src = request.dataURI;
      await image.decode();
      const scale = Math.min( 1, 320 / Math.max( image.naturalWidth, image.naturalHeight ) );
      const $canvas = document.createElement( "canvas" );
      $canvas.width = Math.max( 1, Math.round( image.naturalWidth * scale ) );
      $canvas.height = Math.max( 1, Math.round( image.naturalHeight * scale ) );
      $canvas.getContext( "2d" ).drawImage( image, 0, 0, $canvas.width, $canvas.height );
      preview = $canvas.toDataURL( "image/png" );
    }
  } catch (e) {
    preview = "";
  }

  // ---- The document. The startup data loses the document this page may have
  // started from (the new one replaces it) and the key of its remote-control
  // passkey, which stays on this computer; the saved page reads the scene files
  // and the worker from itself.
  const settings = { ...bootstrapData.settings };
  delete settings.document;
  const widget = JSON.parse( JSON.stringify({ ...bootstrapData, settings }) );
  widget.settings.cache_folder = "#";
  widget.settings.worker_script = workerBlob ? WORKER_KEY : null;
  if( widget.settings.remote_passkey !== undefined && widget.settings.remote_passkey !== null ) {
    try {
      widget.settings.remote_passkey = String( parsePasskey( widget.settings.remote_passkey ).port );
    } catch (e) {
      delete widget.settings.remote_passkey;
    }
  }
  const title = ( typeof settings.title === "string" && settings.title.trim() ) ||
    app.canvas.get_state( "target_subject" ) || "threeBrain viewer";
  const { doc, blocks } = app.viewerDocument.serialize( app, {
    title   : title,
    base    : { widget, files },
    preview : preview,
  });
  return { title, doc, blocks, config, workerBlob };
}

/**
 * The page, as a `Blob`.
 * @param {ViewerApp} app - the viewer
 * @param {object} [options]
 * @param {function} [options.onProgress] - called with a message and a
 *   percentage as the work goes on
 * @returns {Promise<{ blob: Blob, title: string }>}
 */
async function exportViewerHTML( app, { onProgress = () => {} } = {} ) {
  const { title, doc, blocks, workerBlob } = await collectViewerDocument( app, { onProgress } );

  // ---- This bundle: inline in the page, or loaded from a file
  onProgress( "Reading the viewer script...", 20 );
  let bundleText = null;
  if( bundleScript && !bundleScript.src ) {
    bundleText = bundleScript.textContent;
  } else {
    const src = bundleScript?.src ||
      document.querySelector( "script[src*='threebrain-main']" )?.src;
    if( src ) {
      const response = await fetch( src );
      if( response.ok ) { bundleText = await response.text(); }
    }
  }
  if( !bundleText ) { throw new Error( "cannot find the viewer's script to copy" ); }
  // an end tag in the text would end the element early
  bundleText = bundleText.replaceAll( /<\/script/gi, ( match ) => "<\\" + match.slice( 1 ) );

  // ---- The page, as parts of one `Blob`, so no single string holds it all
  const parts = [];
  const tag = ( name, attributes, text ) => {
    const $element = document.createElement( name );
    for( let key in attributes ) { $element.setAttribute( key, attributes[ key ] ); }
    if( typeof text === "string" ) { $element.textContent = text; }
    return $element.outerHTML;
  };

  parts.push(
    "<!DOCTYPE html>\n<html lang='en'>\n<head>\n",
    tag( "meta", { charset : "utf-8" } ), "\n",
    tag( "meta", { name : "viewport", content : "width=device-width, initial-scale=1" } ), "\n",
    tag( "title", {}, title ), "\n",
    tag( "style", {}, "html, body { margin: 0; padding: 0; height: 100%; overflow: hidden; }" ),
    "\n</head>\n<body>\n",
    tag( "div", { id : "threebrain-viewer" } ), "\n"
  );

  // the bytes of a file, one block per partition, each its own base64. The
  // file is read a window at a time, and each window's blocks join the page as
  // one `Blob`, so the tab holds one window of a file at a time.
  const addBlocks = async ( key, blob ) => {
    const type = key.endsWith( "json" ) ? "application/json" : "application/octet-stream";
    let partition = 0;
    for( let from = 0; from < blob.size || partition === 0; from += WINDOW_SIZE ) {
      const bytes = new Uint8Array( await blob.slice( from, from + WINDOW_SIZE ).arrayBuffer() );
      const strings = [];
      for( let start = 0; start < bytes.length || partition === 0; start += PARTITION_SIZE ) {
        const chunk = bytes.subarray( start, start + PARTITION_SIZE );
        strings.push( tag( "script", {
          "type"               : "text/plain;charset=UTF-8",
          "data-for"           : key,
          "data-partition"     : partition,
          "data-type"          : type,
          "data-size"          : blob.size,
          "data-start"         : from + start,
          // sic: the name `EmbeddedData.js` reads
          "data-parition-size" : chunk.length,
        }, bytesToBase64( chunk ) ), "\n" );
        partition++;
      }
      parts.push( new Blob( strings ) );
      // let the page breathe (and the progress bar move) in a large file
      await new Promise(( resolve ) => setTimeout( resolve, 0 ));
    }
  };

  if( workerBlob ) { await addBlocks( WORKER_KEY, workerBlob ); }
  for( let index = 0; index < blocks.length; index++ ) {
    onProgress( `Writing ${ blocks[ index ].key.slice( 1 ) }...`,
      25 + Math.floor( 70 * index / blocks.length ) );
    await addBlocks( blocks[ index ].key, blocks[ index ].blob );
  }

  // `<` as its JSON escape, so the document cannot end its element
  const docJSON = JSON.stringify( doc ).replaceAll( "<", "\\u003c" );
  parts.push(
    tag( "script", { type : "application/json", id : "threebrain-document" }, docJSON ), "\n",
    tag( "script", {}, bundleText ), "\n",
    // starts the viewer from the document, as the htmlwidgets binding
    // (`inst/htmlwidgets/threejs_brain.js`) starts it from R's data
    tag( "script", {}, `
(function () {
  var doc = JSON.parse(document.getElementById("threebrain-document").textContent);
  var x = JSON.parse(JSON.stringify(doc.scene.base.widget));
  x.settings.document = doc;
  window.global_cache = window.global_cache || new threeBrain.StorageCache();
  window.THREE = threeBrain.ExternLibs.THREE;
  var widget = new threeBrain.ViewerWrapper({
    $container: document.getElementById("threebrain-viewer"),
    cache: window.global_cache,
    width: window.innerWidth,
    height: window.innerHeight,
    viewerMode: true
  });
  widget.receiveData({ data: x, reset: false });
  window.addEventListener("resize", function () {
    widget.resize(window.innerWidth, window.innerHeight);
  });
})();
` ), "\n</body>\n</html>\n"
  );
  onProgress( "Done.", 100 );

  return { blob : new Blob( parts, { type : "text/html" } ), title };
}

/**
 * The document of `exportViewerHTML` as one JSON file, as a `Blob`: each
 * asset's bytes inline as `data` (base64) in place of `src`, and no worker
 * (`settings.worker_script` is null). Indented, with `format` first and
 * `assets` last, so the readable part comes first. A viewer opens it when it
 * is dropped on it.
 * @param {ViewerApp} app - the viewer
 * @param {object} [options]
 * @param {function} [options.onProgress] - called with a message and a
 *   percentage as the work goes on
 * @returns {Promise<{ blob: Blob, title: string }>}
 */
async function exportViewerJSON( app, { onProgress = () => {} } = {} ) {
  const { title, doc, blocks } = await collectViewerDocument( app, { onProgress, worker : false } );
  const blobOf = new Map( blocks.map(( { key, blob } ) => [ key, blob ] ) );
  const { assets, ...rest } = doc;

  // the document up to its last field, then the assets, written as parts of
  // one `Blob` so no single string holds every file
  const head = JSON.stringify( rest, null, 2 );
  const parts = [ head.slice( 0, head.lastIndexOf( "}" ) ).trimEnd(), ",\n  \"assets\": {" ];
  const ids = Object.keys( assets );
  for( let index = 0; index < ids.length; index++ ) {
    const { src, ...asset } = assets[ ids[ index ] ];
    onProgress( `Writing ${ asset.name }...`, 25 + Math.floor( 70 * index / ids.length ) );
    parts.push( index === 0 ? "\n" : ",\n", `    ${ JSON.stringify( ids[ index ] ) }: {\n` );
    for( let key in asset ) {
      parts.push( `      ${ JSON.stringify( key ) }: ${ JSON.stringify( asset[ key ] ) },\n` );
    }
    parts.push( "      \"data\": \"" );
    // a window at a time, each window's base64 one `Blob`
    const blob = blobOf.get( src );
    for( let from = 0; from < blob.size; from += JSON_WINDOW ) {
      const bytes = new Uint8Array( await blob.slice( from, from + JSON_WINDOW ).arrayBuffer() );
      const strings = [];
      for( let start = 0; start < bytes.length; start += JSON_CHUNK ) {
        strings.push( bytesToBase64( bytes.subarray( start, start + JSON_CHUNK ) ) );
      }
      parts.push( new Blob( strings ) );
    }
    parts.push( "\"\n    }" );
    // let the page breathe (and the progress bar move) between files
    await new Promise(( resolve ) => setTimeout( resolve, 0 ));
  }
  parts.push( ids.length ? "\n  }\n}\n" : "}\n}\n" );
  onProgress( "Done.", 100 );

  return { blob : new Blob( parts, { type : "application/json" } ), title };
}

export { collectViewerDocument, exportViewerHTML, exportViewerJSON };
