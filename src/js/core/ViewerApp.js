import { Timer } from 'three';
import { ThrottledEventDispatcher } from './ThrottledEventDispatcher.js';
import { Stopwatch } from './Stopwatch.js';
import { asArray } from '../utils/asArray.js';
import { EnhancedGUI } from './EnhancedGUI.js';
import { ViewerControlCenter } from './ViewerControlCenter.js';
import { ViewerCanvas } from './ViewerCanvas.js';
import { VIEW_LAYOUTS, computeViewLayout } from './ViewLayout.js';
import { MouseKeyboard } from './MouseKeyboard.js';
import { CONSTANTS } from './constants.js';
import { requestAnimationFrame } from './requestAnimationFrame.js';
import { CanvasFileLoader2 } from './DataLoaders.js';
import { FileDataHandlerFactory } from '../formats/FileDataHandlerFactory.js';
import { asyncLoaderAvailable, startWorker } from './Workers.js';
import { ViewerDocument } from './ViewerDocument.js';
import {
  decodeEmbeddedBlob, newEmbeddedFolder, registerEmbeddedBlob, forgetEmbeddedBlobs
} from './EmbeddedData.js';

// Misc
import { RAVELogo } from './RAVELogo.js'
import { DemoStage } from '../ext/DemoStage.js'
import { StageTransition } from './StageTransition.js'

const CanvasState = CONSTANTS.CANVAS_RENDER_STATE;

/**
 * How long the pointer must sit outside the viewer before anything still
 * holding the canvas open is treated as a leak. See `updateIdleWatchdog()`.
 */
const IDLE_RENDER_TIMEOUT_SEC = 0.5;

const _updateDataStartEvent = {
  type      : "viewerApp.updateData.start",
  immediate : true
}

const _updateDataEndEvent = {
  type      : "viewerApp.updateData.end",
  immediate : true
}


class ViewerApp extends ThrottledEventDispatcher {

  constructor({

    // Element to store 3D viewer
    $wrapper,

    // in case $wrapper has 0 width or height
    width, height,

    // use cache? true, false, or the cache object
    cache = false,

    // debug mode?
    debug = false,

    // run the renderers on their WebGL2 backend even when WebGPU is available
    forceWebGL = false,

    // draw every canvas with one renderer, hence one GPU device (WebGPU only)
    shareRenderer = true,

  }) {

    super( $wrapper );

    // Flags
    this.debug = debug;
    this.forceWebGL = forceWebGL === true;
    this.shareRenderer = shareRenderer !== false;
    this.isViewerApp = true;
    this.controllerClosed = false;
    this.ready = false;

    // Where the 3D view and the slice panels go, one of `VIEW_LAYOUTS`:
    // 3dview (default, slices float over the 3D view) or sliceview-* (tiled)
    this.viewMode = "3dview";

    // timer reading when the pointer left the viewer; undefined = clock stopped
    this._idleRenderSince = undefined;
    // this.outputId = this.$wrapper.getAttribute( 'data-target' );

    // Shared timebase for everything in this viewer. Advanced exactly once per frame in
    // `render()`, so all stopwatches below observe the same delta within a frame.
    // `connect( document )` makes the Timer skip the gap accumulated while the tab is
    // hidden, instead of reporting one huge delta when it is brought back.
    this.timer = new Timer();
    this.timer.connect( document );

    // clock used by another other than display data
    const globalClock = new Stopwatch( this.timer, false );
    // automatically stops when globalClock.elapsedTime exceeds maxElapsedSec
    globalClock.maxElapsedSec = -1;
    globalClock.setTimeout = ( sec, overwrite = false ) => {

      const timeElapsed = globalClock.running ? globalClock.getElapsedTime() : 0;
      const expectedElapsed = timeElapsed + sec;
      if( overwrite || expectedElapsed > globalClock.maxElapsedSec ) {
        globalClock.maxElapsedSec = expectedElapsed;
      }

      if( !globalClock.running ) {
        // start() re-zeroes the elapsed time
        globalClock.start();
      }
      return timeElapsed;
    };
    this.globalClock = globalClock;

    // data
    this.geoms = [];
    this.settings = {};
    // the files dropped on this scene, kept so the viewer can be saved with
    // them (see `ViewerDocument`)
    this.viewerDocument = new ViewerDocument();
    // the key folder of the files of a document dropped on this viewer
    // (`openDocument`), which it lets go when it shows other data
    this.documentFolder = null;
    this.demoStage = new DemoStage( this );
    this.transitions = [];

    this.fileLoader = new CanvasFileLoader2({
      logger: this.debugVerbose
    });
    this.fileLoader.debug = this.debug;

    // ---- initialize : DOM elements ------------------------------------------
    /** The layout is:
     * $wrapper:
     *   - A: 1. Settings panel
     *        - 2. Controller wrapper
     *          - 3. Controller placeholder ( this one will be replaced )
     *        - 4. Information container
     *          - 5. Progress wrapper
     *            - Progress bar ( for css reasons, this requires a wrapper )
     *          - 6. Information text
     *   - B. Canvas container
     *      - Coronal panel
     *      - Axial panel
     *      - Sagittal panel
     *      - Main canvas
     */
    this.$wrapper = $wrapper;
    // --- Logo ---
    this.$brandWrapper = document.createElement('div');
    this.$brandWrapper.style.width = '100%';
    this.$brandWrapper.style.height = "40px";
    this.$brandWrapper.style.padding = "0 calc(var(--cnt-hp))";

    const $logoWrapper = document.createElement('div');
    $logoWrapper.style.height = "40px";
    $logoWrapper.style.float = "left";
    $logoWrapper.appendChild( RAVELogo );

    this.$brandWrapper.appendChild( $logoWrapper );

    const $RAVEmsgWrapper = document.createElement('div');
    $RAVEmsgWrapper.style.marginLeft = "45px";
    $RAVEmsgWrapper.style.position = "relative";
    $RAVEmsgWrapper.style.height = "40px";

    const $RAVEmsg = document.createElement('div');
    $RAVEmsg.style.position = "absolute";
    $RAVEmsg.style.width = "100%";
    $RAVEmsg.style.top = "50%";
    $RAVEmsg.style.transform = "translate(0, -50%)";
    $RAVEmsg.style.textAlign = "center";
    $RAVEmsg.style.color = "var(--btn-fg)";
    $RAVEmsg.innerHTML = 'Learn more about RAVE<br /><a href="https://rave.wiki/" target="_blank" style="color: var(--tp-blade-foreground-color);">rave.wiki</a> | ';

    // second line: opens `Controller details`, the list of the control panel
    const $detailsLink = document.createElement('a');
    $detailsLink.href = '#';
    $detailsLink.innerText = 'controller details';
    $detailsLink.style.color = 'var(--tp-blade-foreground-color)';
    $RAVEmsg.appendChild( $detailsLink );
    // the list belongs to the control center, which is rebuilt with the panel;
    // whether it shows only the controllers with keyboard shortcuts is kept
    // here, so the choice lasts while the page is open
    this.controllerDetailsShortcutsOnly = false;
    $detailsLink.addEventListener( 'click', ( event ) => {
      event.preventDefault();
      this.controlCenter?.showControllerDetails();
    });

    $RAVEmsgWrapper.appendChild($RAVEmsg);
    this.$brandWrapper.appendChild($RAVEmsgWrapper);

    // the top of the control panel, above the folders: the logo row, then rows
    // that presets add under it (the search box)
    this.$panelHeader = document.createElement('div');
    this.$panelHeader.appendChild( this.$brandWrapper );

    // --- A ---
    // 0. A small message layer at the bottom for links, status, etc.
    this.$messageWrapper = document.createElement('div');
    this.$messageWrapper.style.display = "none";
    this.$messageWrapper.style.position = "absolute";
    this.$messageWrapper.style.width = "calc(100% - 600px)";
    this.$messageWrapper.style.left = "300px";
    this.$messageWrapper.style.bottom = "0";
    this.$messageWrapper.style.textAlign = "center";
    this.$messageWrapper.style.zIndex = "9";

    this.$message = document.createElement('span');
    this.$message.style.textShadow = "2px 0 2px #fff, -2px 0 2px #fff, 0 2px 2px #fff, 0 -2px 2px #fff, 1px 1px 2px #fff, -1px -1px 2px #fff, 1px -1px 2px #fff, -1px 1px 2px #fff";

    this.$messageWrapper.appendChild(this.$message);
    

    // 1. Control panel
    this.$settingsPanel = document.createElement('div');
    this.$settingsPanel.style.maxHeight = `${ height ?? this.$wrapper.clientHeight }px`;
    this.$settingsPanel.classList.add( 'threejs-control' )

    // 2. Controller wrapper
    this.$controllerContainer = document.createElement('div');
    this.$controllerContainer.style.width = '100%';

    // 3. Controller placeholder
    // initialized as placeholder, will be replaced by the control panel
    // this.$controllerGUI = document.createElement('div');

    // 4. Information container
    this.$informationContainer = document.createElement('div');
    this.$informationContainer.style.width = '100%';
    this.$informationContainer.style.padding = '0 0 10px 0'; // avoid ugly text layout

    // 5. Progress
    this.$progressWrapper = document.createElement('div');
    this.$progressWrapper.classList.add( "threejs-control-progress" );
    this.$progress = document.createElement('span');
    this.$progress.style.width = '0';

    // 6. Information text
    this.$informationText = document.createElement('div');
    this.$informationText.style.width = '100%';

    // Assemble A.1-6
    /*    1. Settings panel
     *        - 2. Controller wrapper
     *          - 3. Controller placeholder ( this one will be replaced )
     *        - 4. Information container
     *          - 5. Progress wrapper
     *            - Progress bar ( for css reasons, this requires a wrapper )
     *          - 6. Information text
     */
    // add 3 to 2
    // this.$controllerContainer.appendChild( this.$controllerGUI );
    // add 2 to 1
    this.$settingsPanel.appendChild( this.$controllerContainer );
    // add $progress to 5
    this.$progressWrapper.appendChild( this.$progress );
    // add 5 to 4
    this.$informationContainer.appendChild( this.$progressWrapper );
    // add 6 to 4
    this.$informationContainer.appendChild( this.$informationText );
    // add 4 to 1
    this.$settingsPanel.appendChild( this.$informationContainer );
    // add 1 to $wrapper
    this.$wrapper.appendChild( this.$messageWrapper );
    this.$wrapper.appendChild( this.$settingsPanel );

    // --- B Canvas container ------------------------------------------------
    this.canvas = new ViewerCanvas( this, width, height, 250, false );

    // Add listeners for mouse
    this.mouseKeyboard = new MouseKeyboard( this );

    this.animate();
  }

  get mouseLocation () { return this.mouseKeyboard.mouseLocation; }

  // Do we ever dispose a viewer? probably rare...
  dispose() {
    this._disposed = true;
    super.dispose();
    this.transitions.length = 0;
    // releases the visibilitychange listener installed by timer.connect( document )
    if( this.timer ) {
      try { this.timer.dispose(); } catch (e) {}
    }
    this.mouseKeyboard.dispose();
    if( this.controllerGUI ) {
      try { this.controllerGUI.dispose(); } catch (e) {}
      this.controllerGUI = undefined;
    }
    if( this.controlCenter ) {
      try { this.controlCenter.dispose(); } catch (e) {}
      this.controlCenter = undefined;
    }
  }

  /**
   * Invoke a worker method with fallback to synchronous execution.
   * Uses the existing worker pool infrastructure for efficient task dispatch.
   *
   * @param {Object} options
   * @param {string} options.name - Name of the registered worker method (e.g., "computeVolumeGradients")
   * @param {Array} options.args - Array of arguments to pass to the worker method
   * @param {Function} [options.fallback] - Fallback function if workers unavailable: () => result
   * @param {Array} [options.transferables] - ArrayBuffers to transfer to worker (makes them unusable in main thread)
   * @param {Function} [options.onProgress] - Progress callback
   * @param {string} [options.token] - Unique token for cancellation
   * @param {number} [options.timeOut=30000] - Timeout in milliseconds
   * @returns {Promise<any>} - Result from worker or fallback
   */
  async invokeWorker({
    name,
    args,
    fallback,
    transferables,
    onProgress,
    token,
    timeOut = 30000
  }) {
    const workerScript = this.settings.worker_script;

    // Check if async workers are available for this method
    const available = asyncLoaderAvailable( name, workerScript );

    if ( available !== false ) {
      // Workers available - use them
      try {
        return await startWorker( workerScript, {
          methodNames: available,
          args: args,
          onProgress: onProgress,
          logger: this.debugVerbose.bind(this),
          token: token,
          timeOut: timeOut,
          transferables: transferables
        });
      } catch (e) {
        // A superseded call is a cancellation, not a failure: running its
        // fallback would compute an already-obsolete result on the main thread.
        if ( e && e._muffle === true ) { throw e; }
        if ( typeof fallback !== "function" ) { throw e; }
        // Anything else - a worker that cannot load, a task that threw - is
        // recoverable here, because every caller hands us a way to do the work
        // in this thread. `Workers.js` reports the cause once.
        this.debugVerbose( `[invokeWorker] ${ name } failed in a worker; using the fallback.` );
      }
    }

    // Workers unavailable - use fallback if provided
    if ( typeof fallback === "function" ) {
      return await Promise.resolve( fallback() );
    }

    throw new Error( `Worker unavailable for [${ name }] and no fallback provided` );
  }

  setProgressBar({
    // 0 - 100
    progress, message, details, autoHide = true } = {}) {

    if( progress < 0 ) { return; }
    if( progress >= 100 ) { progress = 100; }

    const oldProgress = this.__progress;
    this.__progress = progress;
    if( message ) {
      this.__message = message;
    }
    this.$progress.style.width = `${ progress }%`;

    if( oldProgress !== progress ) {
      this.debugVerbose(`[ViewerApp.setProgressBar ${ Math.floor(this.__progress) }%]: ${ message } (${ details ?? "no details" })`);
    }
    if( this.__message ) {
      this.$informationText.innerHTML = `<small>${ this.__message }<br />&nbsp;&nbsp;${ details ?? "" }</small>`;
    } else {
      this.$informationText.innerHTML = "";
    }

    if( autoHide && progress >= 99.99999 ) {
      this.$informationContainer.style.display = 'none';
    } else {
      this.$informationContainer.style.display = 'block';
    }
  }

  setMessage( content ) {
    if ( !content || content === "" ) {
      if ( this.$messageWrapper.style.display !== "none" ) {
        this.$message.innerHTML = "";
        this.$message._innerHTML = "";
        this.$messageWrapper.style.display = "none";
      }
    } else {
      if ( this.$message._innerHTML !== content ) {
        this.$message.innerHTML = content;
        this.$message._innerHTML = content;
      }
      if ( this.$messageWrapper.style.display !== "block" ) {
        this.$messageWrapper.style.display = "block";
      }
    }
  }
  

  resize( width, height ) {
    const _width = width ?? this.$wrapper.clientWidth;
    const _height = height ?? this.$wrapper.clientHeight;
    if( _width <= 0 || _height <= 0 ){ // Do nothing! as the canvas is usually invisible
      return ;
    }
    this.$settingsPanel.style.maxHeight = _height + 'px';

    const viewWidth = this.controllerClosed ? _width : ( _width - 300 ),
          viewHeight = _height;

    // With the slice panels hidden there is nothing to tile, so the 3D view
    // takes the whole view; the chosen layout comes back with the panels.
    const viewMode = this.canvas.sideCanvasEnabled ? this.viewMode : "3dview";
    this.canvas.applyViewLayout( computeViewLayout( viewMode, viewWidth, viewHeight ) );

  }

  setViewMode( mode ) {
    this.viewMode = VIEW_LAYOUTS.includes( mode ) ? mode : "3dview";
    this.resize();
  }

  bootstrap( { bootstrapData, reset = false } ) {
    this.debug = this.debug || bootstrapData.debug;
    // what the page started this scene from, which a saved viewer starts from
    this.bootstrapData = bootstrapData;

    // the files of a document dropped on this viewer (`openDocument`), once
    // the viewer gets data from elsewhere
    if( this.documentFolder && this.documentFolder !== bootstrapData.settings.cache_folder ) {
      forgetEmbeddedBlobs( this.documentFolder );
      this.documentFolder = null;
    }

    // read configurations
    const path = bootstrapData.settings.cache_folder + bootstrapData.data_filename;

    this.setProgressBar({
      progress  : 0,
      message   : "Loading configuration files..."
    });

    this.fileLoader.alterFlag();
    const currentLoaderFlag = this.fileLoader.flag;

    const fileReader = new FileReader();
    this.__fileReader = fileReader;

    /**
     * The render process is async and may take time
     * If new data come in and this.render is called,
     * then this.fileLoader.flag will be altered, and this reader
     * is obsolete. In such case, abandon the rendering process
     * as there is a new process rendering up-to-date data
     */
    const readerIsObsolete = ( step ) => {
      const re = currentLoaderFlag !== this.fileLoader.flag;
      if( re ) {
        if( step ) {
          this.debugVerbose( `[ViewerApp.bootstrap]: configuration is obsolete, abandon current process at step [${step}] to yield.` );
        } else {
          this.debugVerbose( "[ViewerApp.bootstrap]: configuration is obsolete, abandon current process to yield." );
        }
      }
      return ( re );
    };

    const parseConfigJSON = (text) => {
      const viewerData = JSON.parse(text);
      viewerData.settings = bootstrapData.settings;

      this.setProgressBar({
        progress  : 5,
        message   : "Updating viewer data..."
      });

      this.updateData({
        data : viewerData,
        reset : reset,
        isObsolete : readerIsObsolete
      })
    }

    let configDataPath = path;

    fileReader.onload = (evt) => {

      fileReader.onload = undefined;
      if( readerIsObsolete( "parsing consiguration" ) ) { return; }

      this.setProgressBar({
        progress  : 5,
        message   : "Parsing configurations..."
      });

      parseConfigJSON( evt.target.result );
    }

    if( path.startsWith("#") ) {
      // embedded in the page, or held in memory for a dropped document
      const blob = decodeEmbeddedBlob( path );
      if( !blob ) {
        throw new Error(`No embedded data block for [${ path }]`);
      }
      fileReader.readAsText( blob );
    } else {
      window.fetch( configDataPath ).then( r => r.blob() ).then( blob => {
        fileReader.readAsText( blob );
      });
    }
  }

  /**
   * Shows a viewer document (`ViewerDocument.read`) in place of what this
   * viewer shows. Its files are held in memory under a key folder of their own
   * (`EmbeddedData.js`), and the viewer gets its scene as new data through its
   * wrapper's `receiveData()` (the wrapper keeps it for re-renders), or
   * `bootstrap()` without one; `updateData` then clears the viewer, loads the
   * scene, and applies the document. This page keeps its own worker, debug
   * switch and remote-control key, and a dropped document runs no code: its
   * `custom_javascript` is left out.
   * @param {object} opened
   * @param {object} opened.doc - the document, without bytes
   * @param {Map<string, Blob>} opened.blobs - the bytes of its assets, by id
   */
  openDocument({ doc, blobs }) {
    const folder = newEmbeddedFolder();
    const files = doc.scene.base.files;
    for( let path in files ) {
      if( blobs.has( files[ path ] ) ) {
        registerEmbeddedBlob( folder + path, blobs.get( files[ path ] ) );
      }
    }
    // every asset at a key of its own, which `ViewerDocument.applyTo` reads
    for( let id in doc.assets ) {
      if( !blobs.has( id ) ) { continue; }
      const key = `${ folder }assets/${ id }`;
      registerEmbeddedBlob( key, blobs.get( id ) );
      doc.assets[ id ].src = key;
    }

    const data = JSON.parse( JSON.stringify( doc.scene.base.widget ) );
    const settings = data.settings;
    const own = this.bootstrapData?.settings ?? {};
    for( let name of [ "worker_script", "debug", "remote_passkey" ] ) {
      if( own[ name ] === undefined ) {
        delete settings[ name ];
      } else {
        settings[ name ] = own[ name ];
      }
    }
    if( settings.custom_javascript ) {
      delete settings.custom_javascript;
    }
    settings.cache_folder = folder;
    settings.document = doc;

    const previous = this.documentFolder;
    this.documentFolder = folder;
    if( previous ) { forgetEmbeddedBlobs( previous ); }

    const wrapper = this.$wrapper.threeBrainViewerWrapper;
    if( wrapper && typeof wrapper.receiveData === "function" ) {
      wrapper.receiveData({ data : data, reset : false });
    } else {
      this.bootstrap({ bootstrapData : data, reset : false });
    }
  }


  enableDebugger() {
    window.app = this;
    window.groups = this.groups;
    window.geoms = this.geoms;
    window.settings = this.settings;
    window.canvas = this.canvas;
    window.controllerGUI = this.controllerGUI;
    this.debug = true;
    this.canvas.debug = true;
    this.canvas.addNerdStats();
    this.fileLoader.debug = true;
  }

  disableDebugger() {
    if( !this.debug ) { return; }
    this.debug = false;
    this.canvas.debug = false;
    // this.canvas.addNerdStats();
    this.fileLoader.debug = false;
    delete window.app;
    delete window.groups;
    delete window.geoms;
    delete window.settings;
    delete window.canvas;
    delete window.controllerGUI;
  }

  async updateData({ data, reset = false, isObsolete = false }) {
    this.dispatch( _updateDataStartEvent );

    const _isObsolete = ( args ) => {
      let re = false;
      if( typeof isObsolete !== 'function' ) {
        re = isObsolete;
      } else {
        try { re = isObsolete( args ); } catch (e) {}
      }
      return re;
    }
    if( _isObsolete( "Updating viewer data" ) ) { return; }

    this.debug = data.settings.debug || false;
    this.transitions.length = 0;

    // clear canvas
    this.canvas.needsUpdate = false;
    this.canvas.clear_all();
    this.viewerDocument.reset();
    if( this.controllerGUI ) {
      try { this.controllerGUI.dispose(); } catch (e) {}
      this.controllerGUI = undefined;
    }
    if( this.controlCenter ) {
      try { this.controlCenter.dispose(); } catch (e) {}
      this.controlCenter = undefined;
    }

    this.groups = asArray( data.groups );
    this.geoms = asArray( data.geoms );
    this.settings = data.settings;
    this.initialControllerValues = data.settings.default_controllers || {};
    this.hasAnimation = data.settings.has_animation;
    this.colorMaps = asArray( data.settings.color_maps );

    // canvas flags
    this.canvas.debug = this.debug;
    this.canvas.mainCamera.needsReset = reset === true;
    // this.shiny.set_token( this.settings.token );
    const workerURL = this.settings.worker_script;
    // this.canvas.workerScript = workerURL;
    this.fileLoader.workerScript = workerURL;
    this.fileLoader.setCacheEnabled( data.settings.enable_cache || false );

    if( this.debug ) {
      this.enableDebugger();
    }


    this.canvas.title = this.settings.title;

    if( _isObsolete("Adding color maps") ) { return; }

    this.colorMaps.forEach( params => {
      // calculate cmap, add time range so that the last value is always displayed
      // let tr = v.time_range;
      this.canvas.createColorMap({
        dataName      : params.name,
        displayName   : params.alias,
        controlColors : asArray( params.color_vals ),

        isContinuous  : params.value_type === "continuous",
        timeRange     : params.time_range,

        valueRange    : params.value_range,
        hardRange     : params.hard_range,

        valueKeys     : asArray( params.value_names )
      });

    });

    if( _isObsolete("Loading group data") ) { return; }

    this.setProgressBar({
      progress  : 10,
      message   : "Loading group data..."
    });

    const nGroups = this.groups.length;
    let count = 1, progressIncrement = 0.5 / nGroups * 40;

    const groupPromises = {};
    const queueGroup = ( g, { message, lazy = false } = {} ) => {

      let item;
      if( groupPromises[ g.name ] ) {
        item = groupPromises[ g.name ];
        if( item.promise ) { return item; }
      } else {
        item = {
          loaded: false,
          definition: g,
        };
        groupPromises[ g.name ] = item;
      }

      if( lazy ) { return item; }

      this.setProgressBar({
        progress : this.__progress + progressIncrement,
        message : `Loading group: ${g.name}`
      });

      item.loaded = false;

      item.promise = this.canvas.add_group(g, this.settings.cache_folder, ( msg ) => {
        this.setProgressBar({
          progress : this.__progress,
          message: message,
          details : `from group ${g.name} (${count}/${ nGroups }) <br />&nbsp;&nbsp;loading ${msg}`
        });
      }).then(() => {
        item.loaded = true;
        count++;
        this.setProgressBar({
          progress : this.__progress + progressIncrement,
          message : `Loaded group: ${g.name}`
        });
      });

      return item;
    };

    this.groups.forEach((g, ii) => {

      if( g.name.startsWith("_") ) {
        // Must load before loading any object
        queueGroup( g );
      } else {
        queueGroup( g, { lazy: true } );
      }

    })

    // in the meanwhile, sort geoms
    this.geoms.sort((a, b) => {
      return( a.render_order - b.render_order );
    });

    for( let groupName in groupPromises ) {
      const promise = groupPromises[ groupName ].promise;
      if( promise ) { await promise; }
    }

    if( _isObsolete("Adding geometries") ) { return; }

    const nGeoms = this.geoms.length;
    const geomPromises = [];
    const queueObject = ( g ) => {
      if( _isObsolete("Loaded group data") ) { return; }
      const message = `Adding object ${g.name}`;
      this.setProgressBar({
        progress : this.__progress + 40 / nGeoms,
        message : message
      });

      try {
        this.canvas.add_object( g, ( msg ) => {
          this.setProgressBar({
            progress : this.__progress,
            message : message,
            details : msg
          });
        });
        this.setProgressBar({
          progress : this.__progress,
          message : `Added object ${g.name}`
        });
      } catch (e) {
        console.warn( e );
      }

    };
    this.geoms.forEach( (g) => {
      const message = `Adding object ${g.name}`;

      let groupPromise = null;
      if( g && g.group && typeof g.group.group_name === "string" ) {
        let queuedGroupItem = groupPromises[ g.group.group_name ];
        if( queuedGroupItem && !queuedGroupItem.loaded ) {
          const promise = queueGroup( queuedGroupItem.definition, { lazy: false, message: message } )
            .promise.then(() => { queueObject( g ); });
          geomPromises.push( promise );
          return;
        }
      }
      queueObject( g );

    });

    this.setProgressBar({
      progress : this.__progress,
      message : "Waiting for the file loaders..."
    });

    if( geomPromises.length ) {
      await Promise.all( geomPromises );
    }
    if( _isObsolete("finalization") ) { return; }

    this.setProgressBar({
      progress : 90,
      message : "Finalizing..."
    });


    // ---- Finalizing: add controllers ----------------------------------------
    this.updateControllers({ reset : true });


    // FIXME: Add driver, which contains shiny support
    // this.shiny.register_gui( this.gui, this.presets );


    this.resize( this.$wrapper.clientWidth, this.$wrapper.clientHeight );

    // Force starting rendering
    this.canvas.render();
    this.canvas.needsUpdate = true;

    if( typeof( callback ) === 'function' ){
      try {
        callback();
      } catch (e) {
        console.warn(e);
      }
    }

    // canvas is ready. set flag
    this.ready = true;

    // run customized js code
    if( this.settings.custom_javascript &&
        this.settings.custom_javascript !== ''){

      this.debugVerbose("[ViewerApp.updateData]: Executing customized js code:\n"+this.settings.custom_javascript);
      (( viewerApp ) => {
        try {
          ((canvas, controlCenter, app) => {
            eval( this.settings.custom_javascript );
          }) (
            this.canvas,
            this.controlCenter,
            this
          )
        } catch (e) {
          console.warn(e);
        }
      })( this );
    }

    // A saved viewer (`exportViewerHTML`): the files dropped on it, and how it
    // looked, on top of the scene
    if( this.settings.document ) {
      this.setProgressBar({
        progress : 95,
        message : "Adding the saved files and views..."
      });
      await this.viewerDocument.applyTo( this, this.settings.document, {
        isObsolete : () => _isObsolete( "Applying the viewer document" )
      });
      if( _isObsolete( "Applied the viewer document" ) ) { return; }
    }

    // Make sure it's hidden though progress will hide it
    this.$informationContainer.style.display = 'none';

    this.setProgressBar({
      progress : 100,
      message : "Done."
    });

    this.dispatch( _updateDataEndEvent );

  }

  updateElectrodeData({ data, palettes, valueRanges, updateDisplay = true, override = false }) {
    // data is a data frame with Electrode/Channel, Subject (Opt),
    // Time (opt), values
    // type is either continuous or discrete
    //

    if( !data || !Array.isArray(data) || !data.length ) { return; }
    const sample = data[ 0 ];
    if( sample["Electrode"] === undefined ) { return; }
    const hasTime = sample[ "Time" ] !== undefined;
    const hasSubject = sample[ "Subject" ] !== undefined;
    const defaultSubject = this.canvas.get_state("target_subject");

    // parse and guess data types:
    const keyframes = {};
    // used to store the colormap parameters
    const colorMapParams = {};
    // used to store if the colormap should be continuous
    const dataDiscrete = {};

    const RESERVED_HEADER = ["Electrode", "Time", "Subject"];

    data.forEach(sample => {
      for(let name in sample) {
        const value = sample[ name ];
        let dataType = dataDiscrete[ name ];
        if( dataType === true ) { return; }
        switch( value ) {
          case "NaN":
          case "":
          case "Inf":
          case "Infinity":
          case "NA":
          case "n/a":
            return;
          default:
          {
            try {
              if( isNaN( parseFloat( value ) ) ) {
                dataDiscrete[ name ] = true;
              }
            } catch (e) {}
          }
        }
      }
    });

    const ensureData = ( name, electrode, subject ) => {
      if( keyframes[ subject ] === undefined ) { keyframes[ subject ] = {}; }
      const subjectKeyframes = keyframes[ subject ];

      // get data type
      let existingColorMap = this.canvas.colorMaps.get( name );
      let existingParams = colorMapParams[ name ];
      let overrideParams = false,
          overrideColorMap = override;

      let isDiscrete = dataDiscrete[ name ] === true;
      if ( !isDiscrete && existingColorMap ) {
        isDiscrete = !existingColorMap.isContinuous;
      }
      if ( !isDiscrete && existingParams ) {
        isDiscrete = !colorMapParams[ name ].isContinuous;
      }

      if( existingColorMap && existingColorMap.isContinuous && isDiscrete ) {
        overrideColorMap = true;
      }
      if( existingParams && existingParams.isContinuous && isDiscrete ) {
        overrideParams = true;
      }


      const value = sample[ name ];


      // create parameters for colormaps
      if( overrideParams || !existingParams ) {

        if( !overrideColorMap && existingColorMap ) {

          // using existing colormap to construct parameters
          const cmapParam = {
            "dataName"      : name,
            "displayName"   : name,
            "isContinuous"  : !isDiscrete,
            "controlColors" : [],
            "timeRange"     : hasTime ? [sample.Time, sample.Time] : null,   // time range where the color map is valid
            "valueRange"    : [
              existingColorMap.minV ?? existingColorMap._defaultMinV,
              existingColorMap.maxV ?? existingColorMap._defaultMaxV
            ],
            "hardRange"     : [existingColorMap._minV, existingColorMap._maxV],
            "valueKeyCount" : isDiscrete ? {} : null, // This one will be used to calculate `valueKeys`
          };
          if ( isDiscrete ) {
            const discreteControlColors = ['0xFFA500','0x1874CD','0x006400','0xFF4500','0xA52A2A','0x7D26CD','0x5A5156','0xE4E1E3','0xF6222E','0xFE00FA','0x16FF32','0x3283FE','0xFEAF16','0xB00068','0x1CFFCE','0x90AD1C','0x2ED9FF','0xDEA0FD','0xAA0DFE','0xF8A19F','0x325A9B','0xC4451C','0x1C8356','0x85660D','0xB10DA1','0xFBE426','0x1CBE4F','0xFA0087','0xFC1CBF','0xF7E1A0','0xC075A6','0x782AB6','0xAAF400','0xBDCDFF','0x822E1C','0xB5EFB5','0x7ED7D1','0x1C7F93','0xD85FF7','0x683B79','0x66B0FF','0x3B00FB'];
            existingColorMap.keys.forEach((key, ki) => {
              cmapParam.valueKeyCount[ key ] = 1;
              if( ki < existingColorMap.map.length ) {
                cmapParam.controlColors.push( existingColorMap.map[ ki ][1] );
              } else {
                cmapParam.controlColors.push( discreteControlColors[ ki % discreteControlColors.length ] );
              }
            });
            // For discrete colors, the
            cmapParam.controlColors.push( 0x000000 );
          } else {
            existingColorMap.map.forEach(keyColor => {
              cmapParam.controlColors.push( keyColor[1] );
            });
          }
          colorMapParams[ name ] = cmapParam;
        } else {
          // get control colors
          let controlColors;
          try {
            controlColors = palettes[ name ];
            if( !Array.isArray(controlColors) || controlColors.length === 0 ) {
              controlColors = undefined;
            } else if( isDiscrete ) {
              // make sure controlColors.length is cmap.n + 1
              controlColors.push( '0x000000' );
            }
          } catch (e) {}
          if( !Array.isArray(controlColors) ) {
            if( isDiscrete ) {
              controlColors = ['0xFFA500','0x1874CD','0x006400','0xFF4500','0xA52A2A','0x7D26CD','0x5A5156','0xE4E1E3','0xF6222E','0xFE00FA','0x16FF32','0x3283FE','0xFEAF16','0xB00068','0x1CFFCE','0x90AD1C','0x2ED9FF','0xDEA0FD','0xAA0DFE','0xF8A19F','0x325A9B','0xC4451C','0x1C8356','0x85660D','0xB10DA1','0xFBE426','0x1CBE4F','0xFA0087','0xFC1CBF','0xF7E1A0','0xC075A6','0x782AB6','0xAAF400','0xBDCDFF','0x822E1C','0xB5EFB5','0x7ED7D1','0x1C7F93','0xD85FF7','0x683B79','0x66B0FF','0x3B00FB'];
            } else {
              controlColors = ['0x053061','0x09386C','0x0D4178','0x124984','0x165290','0x1B5A9C','0x1F63A8','0x246BAE','0x2A72B2','0x2F79B5','0x3480B9','0x3A87BD','0x3F8EC0','0x4896C4','0x549EC9','0x61A6CD','0x6DADD1','0x7AB5D5','0x86BDDA','0x92C5DE','0x9CCAE1','0xA6CFE3','0xB0D4E6','0xBAD9E9','0xC4DEEC','0xCEE3EF','0xD6E8F1','0xDEECF4','0xE5F0F6','0xECF4F9','0xF4F8FB','0xFBFCFD','0xFEFCFA','0xFEF6F1','0xFEF0E8','0xFDEBDF','0xFDE5D7','0xFDDFCE','0xFCD9C4','0xFBD0B9','0xF9C8AE','0xF8BFA3','0xF7B799','0xF5AE8E','0xF4A583','0xEF9B7A','0xEA9072','0xE68569','0xE17A61','0xDC6F58','0xD76450','0xD25949','0xCC4D44','0xC7423E','0xC13639','0xBB2B34','0xB6202E','0xAE162A','0xA21328','0x960F26','0x8A0B24','0x7E0722','0x720320','0x67001F'];
            }
          }

          colorMapParams[ name ] = {
            "dataName"      : name,
            "displayName"   : name,
            "controlColors" : controlColors,      // array of colors (key colors) or color name
            "isContinuous"  : !isDiscrete,
            "timeRange"     : hasTime ? [sample.Time, sample.Time] : null,   // time range where the color map is valid
            "valueRange"    : isDiscrete ? [-1, 1] : [0, 0],
            "hardRange"     : null,
            "valueKeyCount" : isDiscrete ? {} : null, // This one will be used to calculate `valueKeys`
          };

        }

      }

      if( !subjectKeyframes[ name ] ) {
        subjectKeyframes[ name ] = {};
      }
      if( !subjectKeyframes[ name ][ electrode ] ) {
        subjectKeyframes[ name ][ electrode ] = {
          "name" : name,
          "timeValues": [],
          "data_type": isDiscrete ? "discrete" : "continuous",
        };
      }
    }

    data.forEach(( row ) => {
      const chan = parseInt( row.Electrode );
      if( isNaN( chan ) || chan <= 0 ) { return; }

      const time = hasTime ? parseFloat( row.Time ) : 0.;
      if( isNaN( time ) ) { return; }

      const subject = row.Subject ?? defaultSubject;

      for( let name in row ) {
        if( RESERVED_HEADER.includes(name) ) { continue; }
        ensureData( name, chan, subject );

        const keyframe = keyframes[ subject ][ name ][ chan ];
        const cmapParam = colorMapParams[ name ];
        let value = row[ name ];

        if( cmapParam.isContinuous ) {
          switch( value ) {
            case "Inf":
            case "inf":
            case "Infinite":
            case "infinite":
            case "Infinity":
            case "infinity":
              value = Infinity;
              break;
            case "-Inf":
            case "-inf":
            case "-Infinite":
            case "-infinite":
            case "-infinity":
            case "-Infinity":
              value = -Infinity;
              break;
            default:
              value = parseFloat( value );
          }
          if( isFinite( value ) ) {
            if( value < cmapParam.valueRange[0] ) {
              cmapParam.valueRange[0] = value;
            } else if ( value > cmapParam.valueRange[1] ) {
              cmapParam.valueRange[1] = value;
            }
          }

        } else {
          value = `${ value }`;
          cmapParam.valueKeyCount[ value ] = (cmapParam.valueKeyCount[ value ] ?? 0) + 1;
        }

        keyframe.timeValues.push({
          time: time,
          value: value
        });

        if( hasTime ) {
          if( time < cmapParam.timeRange[0] ) {
            cmapParam.timeRange[0] = time;
          } else if ( time > cmapParam.timeRange[1] ) {
            cmapParam.timeRange[1] = time;
          }
        }
      }

    });

    // Create colormaps
    let lastName = "";
    for( let name in sample ) {
      const cmapParam = colorMapParams[ name ];
      if( cmapParam ) {
        lastName = name;

        if( cmapParam.isContinuous ) {
          let rangeSet = false;
          try {
            const range = valueRanges[ name ];
            if ( Array.isArray( range ) && range.length >= 2 ) {
              const minV = range[0],
                    maxV = range[1];
              if( typeof minV === "number" && typeof maxV === "number" &&
                  !isNaN(minV) && !isNaN(maxV) && minV <= maxV ) {
                cmapParam.valueRange = [ minV, maxV ];
                rangeSet = true;
              }
            }
          } catch (e) {}
          if( !rangeSet && cmapParam.valueRange ) {
            const vMax = Math.max(
              cmapParam.valueRange[0],
              cmapParam.valueRange[1],
              -cmapParam.valueRange[0],
              -cmapParam.valueRange[1]
            );
            cmapParam.valueRange[0] = -vMax;
            cmapParam.valueRange[1] = vMax;
          }
        } else {
          cmapParam.valueKeys = Object.keys( cmapParam.valueKeyCount ).sort();
        }
        this.canvas.createColorMap( cmapParam );
      }
    }

    this.dispatch({
        type      : "viewerApp.electrodes.updateData",
        immediate : true,
        data      : keyframes,
    });

    try {
      if( updateDisplay === true ) {
        this.controlCenter.updateElectrodeDisplayNames( lastName );
      } else if ( typeof updateDisplay === "string" ) {
        this.controlCenter.updateElectrodeDisplayNames( updateDisplay );
      } else {
        // Still update, since the option list needs to update
        // When the value is `""`, the
        // controlCenter.updateElectrodeDisplayNames will try to
        // set a valid display name
        this.controlCenter.updateElectrodeDisplayNames( "" );
      }
    } catch (e) {}
  }

  updateControllers( { reset = false } = {} ) {
    if( this.controllerGUI ) {
      try { this.controllerGUI.dispose(); } catch (e) {}
      this.controllerGUI = undefined;
    }
    if( this.controlCenter ) {
      try { this.controlCenter.dispose(); } catch (e) {}
      this.controlCenter = undefined;
    }
    this.controllerGUI = new EnhancedGUI({
      autoPlace: false,
      title : "RAVE Viewer Control Panel",
      logoElement : this.$panelHeader
    });
    // --------------- Register GUI controller ---------------
    // Set default on close handler
    this.controllerGUI.addEventListener( "open", ( event ) => {
      if( event.folderPath !== "" ) { return; }
      this.controllerClosed = false;
      this.resize( this.$wrapper.clientWidth, this.$wrapper.clientHeight );
    });
    this.controllerGUI.addEventListener( "close", ( event ) => {
      if( event.folderPath !== "" ) { return; }
      this.controllerClosed = true;
      this.resize( this.$wrapper.clientWidth, this.$wrapper.clientHeight );
    });

    this.$controllerContainer.innerHTML = '';

    if( this.settings.hide_controls ) {

      // Do not show controller GUI at all.
      this.controllerClosed = true;
      this.controllerGUI.hide();

    } else {

      this.controllerGUI.show();
      if( this.settings.control_display ) {
        this.controllerClosed = false;
      } else {
        // fold the controller GUI
        this.controllerClosed = true;
      }
    }
    if( this.controllerClosed ) {
      this.controllerGUI.close();
    } else {
      this.controllerGUI.open();
    }

    this.$controllerContainer.appendChild( this.controllerGUI.domElement );


    this.controllerGUI.addFolder( "Export Settings" );
    this.controllerGUI.addFolder( "Volume Settings" );
    this.controllerGUI.addFolder( "Surface Settings" );
    this.controllerGUI.addFolder( "Tractography Settings" );
    this.controllerGUI.addFolder( "Electrode Settings" );

    // ---- Add Presets --------------------------------------------------------
    const enabledPresets = this.settings.control_presets;
    this.controlCenter = new ViewerControlCenter( this );
    this.controlCenter.toggleDebugger = () => {
      if( this.debug ) {
        this.disableDebugger();
      } else {
        this.enableDebugger();
      }
    }
    // ---- Defaults -----------------------------------------------------------
    this.controlCenter.addPreset_controllerSearch();
    this.controlCenter.addPreset_background();
    this.controlCenter.addPreset_setCameraPosition2();
    this.controlCenter.addPreset_compass();
    this.controlCenter.addPreset_recorder();
    this.controlCenter.addPreset_resetCamera();
    this.controlCenter.addPreset_copyViewerState();
    this.controlCenter.addPreset_bookmark();
    this.controlCenter.addPreset_exportViewer();
    this.controlCenter.addPreset_focusObject();
    this.controlCenter.addPreset_remoteControl();
    // this.controlCenter.addPreset_recorder();

    // ---- Side canvas --------------------------------------------------------
    if( this.settings.side_camera ){
    //   // this.gui.add_folder('Side Canvas').open();
      this.controlCenter.addPreset_enableSidePanel();
      this.controlCenter.addPreset_resetSidePanel();
      this.controlCenter.addPreset_sideSlices();
      this.controlCenter.addPreset_sideViewElectrodeThreshold();
    }

    // ---- Subject volume, surface, and electrodes ----------------------------
    this.controlCenter.addPreset_subject2();
    this.controlCenter.addPreset_surface_type2();
    this.controlCenter.addPreset_surface_subcortical();
    this.controlCenter.addPreset_surface_color();
    this.controlCenter.addPreset_map_template();
    this.controlCenter.addPreset_electrodes();
    this.controlCenter.addPreset_voxel();
    this.controlCenter.addPreset_tractography();

    // ---- Localization -------------------------------------------------------
    if( enabledPresets.includes( "localization" )) {
      this.controlCenter.addPreset_localization();
    }

    // ---- ACPC Realignment ---------------------------------------------------
    if( enabledPresets.includes( "acpcrealign" )) {
      this.controlCenter.addPreset_acpcrealign();
    }

    // ---- Custom File upload -------------------------------------------------
    this.controlCenter.addPreset_dragdrop();

    // ---- Data Visualization -------------------------------------------------
    this.controlCenter.addPreset_animation();
    this.controlCenter.addPreset_display_highlights();

    // ---- QR Code ----------
    this.controlCenter.addPreset_qrcode();

    if( enabledPresets.includes( "hiddenFeatures" )) {
      this.controlCenter.addPreset_hiddenFeatures();
    }

    // Update inputs that require selectors since the options might vary
    this.controlCenter.updateSelectorOptions();


    // The following stuff need to run *after* controller set up
    // TODO: consider moving these to the canvas class
    /* Update camera zoom. If we set camera position, then shiny will behave weird and we have to
    * reset camera every time. To solve this problem, we only reset zoom level
    *
    * this is the line that causes the problem
    */
    this.canvas.mainCamera.setZoom({ zoom : this.settings.start_zoom });
    this.canvas.setFontSize( this.settings.font_magnification || 1 );

    // Compile everything
    // this.canvas.main_renderer.compile( this.canvas.scene, this.canvas.mainCamera );

    // Set side camera
    if( this.settings.side_camera || false ){

      // Set canvas zoom-in level
      if( this.settings.side_display || false ){
        this.canvas.enableSideCanvas();
        // reset so that the size is displayed correctly
        // this._reset_flag = true;
      }else{
        this.canvas.disableSideCanvas();
      }

    }else{
      this.canvas.disableSideCanvas();
    }

    // remember last settings

    if( reset ) {
      this.controllerGUI.setFromDictionary( this.initialControllerValues );
    }

  }

  // Do not call this function directly after the initial call
  // use "this.canvas.needsUpdate = true;" to render once
  // use "this.canvas.needsUpdate = 1;" to keep rendering
  // this.pauseAnimation(1); to stop rendering
  // Only use 0 or 1
  animate(){

    // a disposed canvas has no scene or renderers left to draw with
    if( this._disposed || this.canvas._disposed ){ return; }
    this.canvas.rendering = true;

    requestAnimationFrame( this.animate.bind(this) );

    // If this.$el is hidden, do not render
    if( !this.ready || this.$wrapper.clientHeight <= 0 ){
      return;
    }

    const _width = this.canvas.domElement.width;
    const _height = this.canvas.domElement.height;

    // Do not render if the canvas is too small
    // Do not change flags, wait util the state come back to normal
    if(_width <= 10 || _height <= 10) { return; }

    // Advance the shared timebase once per frame, before anything reads a delta or an
    // elapsed time, so every consumer in this frame sees the same values.
    this.timer.update();

    if( this.transitions.length > 0 ) {
      this.transitions.forEach( transition => {
        transition.update();
      });
    }

    // check if globalClock is running
    if( this.globalClock.running ) {
      // update canvas
      this.canvas.needsUpdate = true;

      // pause rendering (if possible) on the next cycle
      if( this.globalClock.maxElapsedSec < this.globalClock.getElapsedTime() ) {
        this.globalClock.stop();
        this.globalClock.maxElapsedSec = -1;
      }

    }

    this.updateDemo();

    // needs to incrementTime after update so chosen object information can be up to date
    this.canvas.incrementTime();
    this.canvas.update();

    if( this.controlCenter ) {
      this.controlCenter.update();
    }

    this.updateIdleWatchdog();

    this.canvas.render();

    this.canvas.rendering = false;

	}

  /**
   * Safety net for render-on-demand. With the pointer outside the viewer
   * entirely and no trackball motion in flight, nothing on screen is waiting on
   * a repaint, so anything still holding a *persistent* render bit is a leak.
   * Give it `IDLE_RENDER_TIMEOUT_SEC`, then clear it.
   *
   * Only `TrackballChange` is cleared, deliberately:
   *
   * - `RenderOnce` must survive. A repaint asked for through `needsUpdate` -
   *   Shiny pushing data, an async load finishing, a transition stepping -
   *   lands as `RenderOnce` back in `canvas.update()`, before this runs.
   *   Clearing it would swallow those updates while the mouse is away.
   * - `Animate` must survive, so playback keeps running unattended.
   *
   * The exemption is `_motionActive` rather than "a pointer is down", because
   * that also covers the damping tail after the release: it is the same gesture
   * the user started, and on a slow display it can outlast the timeout. The
   * tail is bounded, so this cannot defer the watchdog indefinitely.
   */
  updateIdleWatchdog() {

    const pointerInside = this.mouseLocation !== MouseKeyboard.OFF_VIEWER;

    if( pointerInside || this.canvas.trackball._motionActive ) {
      this._idleRenderSince = undefined;
      return;
    }

    const now = this.timer.getElapsed();

    if( this._idleRenderSince === undefined ) {
      this._idleRenderSince = now;
      return;
    }

    if( now - this._idleRenderSince < IDLE_RENDER_TIMEOUT_SEC ) { return; }

    // left armed, so the clamp re-applies every frame the condition holds
    this.canvas.setRenderFlag(
      CanvasState.TrackballChange ^ CanvasState.Mask, "&",
      "Pointer idle outside the viewer" );

  }

	// For demo use
  updateDemo() {
    if( this.demoStage._paused ) { return; }
    this.demoStage.update();
  }

  startDemo() {
    this.demoStage._paused = false;
    this.demoStage.init();

    window.addEventListener("blur", this.pauseDemo);
    window.addEventListener("focus", this.resumeDemo);
  }

  stopDemo() {
    window.removeEventListener("blur", this.pauseDemo);
    window.removeEventListener("focus", this.resumeDemo);
    this.demoStage.dispose();
    this.demoStage._paused = true;
  }

  pauseDemo = () => {
    this.demoStage._paused = true;
  }

  resumeDemo = () => {
    this.demoStage._paused = false;
  }

  addTransitions( transitionData = [], parameters = {} ) {
    // TODO: clean transitionData

    if( transitionData.length > 0 ) {
      const transition = new StageTransition( this, transitionData, parameters);
      this.transitions.push( transition );
      return transition;
    }
    return null;
  }

  async handleFileData ( data, filename, options = {} ) {
    // the subject the handlers add to (read before the first `await`, as they
    // do; `ViewerDocument.applyTo` relies on it)
    const targetSubject = this.canvas.get_state( "target_subject" );
    const handlerNames = [];
    for(let handlerName in FileDataHandlerFactory ) {
      const clsDef = FileDataHandlerFactory[handlerName];
      const handler = new clsDef();

      try {

        if( !handler.testData( data, filename ) ) {
          continue;
        }
        this.debugVerbose(`Attempting handler [${handlerName}] for file: ${filename}`);
        handler.handleData( data, this, filename, options );
        handlerNames.push( handlerName );

        if( handler.isFinal ) {
          this.debugVerbose(`Successfully using handler [${handlerName}]. This handler is final, hence skipping other handlers.`);
          break;
        } else {
          this.debugVerbose(`Successfully using handler [${handlerName}]. Trying next.`);
        }
      } catch (e) {
        if( this.debug ) {
          this.debugVerbose(e);
        } else {
          console.warn(e)
        }
      }
    }

    // A dropped file (`options.file`) is kept, so the viewer can be saved with it
    if( options.file && handlerNames.length ) {
      try {
        await this.viewerDocument.recordDrop( options.file, filename, handlerNames, targetSubject );
      } catch (e) {
        console.warn( `Cannot keep a copy of ${ filename }; a saved viewer will not have it: ${ e?.message ?? e }` );
      }
    }
    return handlerNames;
  }

}

export { ViewerApp };
