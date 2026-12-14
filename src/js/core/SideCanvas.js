import { CONSTANTS } from './constants.js';
import { Vector3, Matrix4, OrthographicCamera, DirectionalLight, Quaternion } from 'three';
import { createSideRendererInterface } from './createRenderer.js';
import { get_element_size } from '../utils.js';
import { makeDraggable } from '../utils/draggable.js';
import { makeResizable } from '../utils/resizable.js';

const tmpVec3 = new Vector3();
const tmpVec3Alt = new Vector3();
const tmpQuaternion = new Quaternion();
const tmpMat4 = new Matrix4();


const SIDECANVAS_ZINDEX_BASE = CONSTANTS.ZINDEX_BASE + 1;

class SideCanvas {

  get zIndex () {
    const re = parseInt( this.$el.style.zIndex );
    if( isNaN(re) ) { return( 0 ); }
    return re - SIDECANVAS_ZINDEX_BASE;
  }
  set zIndex (v) {
    this.$el.style.zIndex = v + SIDECANVAS_ZINDEX_BASE;
  }

  set enabled( v ) {
    if( v ) {
      this._enabled = true;
	    this.$el.style.display = 'block';
    } else {
      this._enabled = false;
	    this.$el.style.display = 'none';
    }
  }

  get enabled () {
    return this._enabled;
  }

  // A locked panel sits in a cell of a tiled view layout: it cannot be
  // dragged, resized, or reset to the floating column
  set locked( v ) {
    this._locked = v === true;
    this.$el.classList.toggle( 'locked', this._locked );
  }

  get locked () {
    return this._locked;
  }

  _updateRenderThreshold( distance, save = true ) {
    if( distance && typeof distance === "object" ) {
      if( save ) {
        if( typeof distance.near === "number" ) {
          this._renderThreshold.near = Math.abs( distance.near );
        }
        if( typeof distance.far === "number" ) {
          this._renderThreshold.far = Math.abs( distance.far );
        }
      }
    }
    distance = this._renderThreshold;
    // A radiographic camera looks from the other side (see `set radiographic`):
    // near and far swap, so the slab stays where it is in the world
    if( this._radiographic ) {
      this.camera.near = 500 - distance.far;
      this.camera.far = 500 + distance.near;
    } else {
      this.camera.near = 500 - distance.near;
      this.camera.far = 500 + distance.far;
    }
    this.camera.updateProjectionMatrix();
    this.mainCanvas.needsUpdate = true;
  }
  get renderThreshold() {
    return this._renderThreshold;
  }

  set renderThreshold( distance ) {
    this._updateRenderThreshold( distance );
  }

  zoom( level ) {

    // { enabled: true, fullWidth: 256, fullHeight: 256, offsetX: 0, offsetY: 0, width: 256, height: 256 }
    const view = this.camera.view;
    // the world origin along this camera's screen axes (turned in radiographic
    // view): mm right of (x) and above (y) the crosshair
    this.mainCanvas.crosshairGroup.worldToLocal( tmpVec3.set(0, 0, 0) )
      .applyQuaternion( tmpQuaternion.copy( this.camera.quaternion ).invert() );

    const boundingCenterX = -tmpVec3.x;
    const boundingCenterY = tmpVec3.y;

    // the crosshair, in mm from the full view's left and top edges (the full
    // view is 256 mm across the panel's shorter side, see `_onResize`)
    let viewCenterX = view.fullWidth / 2;
    let viewCenterY = view.fullHeight / 2;

    // If we want to center the side-camera at origin
    // viewCenterY -= boundingCenterY;
    // viewCenterX -= boundingCenterX;

    if( level ) {
      this.zoomLevel = level;
    }
    if( this.zoomLevel > CONSTANTS.SIDE_CAMERA_MAX_ZOOM ) { this.zoomLevel = CONSTANTS.SIDE_CAMERA_MAX_ZOOM; }
    if( this.zoomLevel < CONSTANTS.SIDE_CAMERA_MIN_ZOOM ) { this.zoomLevel = CONSTANTS.SIDE_CAMERA_MIN_ZOOM; }

    view.width = view.fullWidth / this.zoomLevel;
    view.height = view.fullHeight / this.zoomLevel;

    view.offsetX = viewCenterX - view.width / 2.0;
    view.offsetY = viewCenterY - view.height / 2.0;

    // The window stays inside the 256 mm field around the origin; one at
    // least as wide (tall) as the field, as at zoom 1 or along the longer side
    // of a panel that is not square, is centered on it instead
    const fieldLeft = viewCenterX - boundingCenterX - 128,
          fieldTop = viewCenterY - boundingCenterY - 128;

    if( view.width >= 256 ) {
      view.offsetX = fieldLeft + ( 256 - view.width ) / 2;
    } else if( view.offsetX < fieldLeft ) {
      view.offsetX = fieldLeft;
    } else if ( view.offsetX + view.width > fieldLeft + 256 ) {
      view.offsetX = fieldLeft + 256 - view.width;
    }

    if( view.height >= 256 ) {
      view.offsetY = fieldTop + ( 256 - view.height ) / 2;
    } else if( view.offsetY < fieldTop ) {
      view.offsetY = fieldTop;
    } else if ( view.offsetY + view.height > fieldTop + 256 ) {
      view.offsetY = fieldTop + 256 - view.height;
    }

    this.camera.setViewOffset(
      view.fullWidth,
      view.fullHeight,
      view.offsetX,
      view.offsetY,
      view.width,
      view.height
    );
    // this.camera.updateProjectionMatrix();
    this.mainCanvas.needsUpdate = true;
  }

  zoomIn() {
    this.zoom( this.zoomLevel * CONSTANTS.SIDE_CAMERA_ZOOM_SPEED );
  }
  zoomOut() {
    this.zoom( this.zoomLevel / CONSTANTS.SIDE_CAMERA_ZOOM_SPEED );
  }

  raiseTop() {
    if( !this.mainCanvas.sideCanvasEnabled ) { return }

    const sideCanvasCollection = this.mainCanvas.sideCanvasList;

    let zIndex = [
      [parseInt(sideCanvasCollection.coronal.zIndex), 'coronal'],
      [parseInt(sideCanvasCollection.axial.zIndex), 'axial'],
      [parseInt(sideCanvasCollection.sagittal.zIndex), 'sagittal']
    ];
    zIndex.sort((v1,v2) => {return(v1[0] - v2[0])});
    zIndex.forEach((v, ii) => {
      const type = v[ 1 ];
      sideCanvasCollection[ type ].zIndex = ii;
    });
    this.zIndex = 4;
  }

  reset({
    zoomLevel = false, position = true, size = true, crosshair = false
  } = {}) {
    let width, height, offsetX, offsetY;
    if( position === true ) {
      offsetX = 0;
      offsetY = this.order * width;
    } else if (Array.isArray(position) && position.length == 2) {
      offsetX = position[0];
      offsetY = position[1];
    }
    if( size === true ) {
      const defaultWidth = Math.ceil( this.mainCanvas.side_width );
      width = defaultWidth;
      height = defaultWidth;
    }
    this.setDimension({
      width   : width,
      height  : height,
      offsetX : offsetX,
      offsetY : offsetY
    });

    if( crosshair ) {
      this.mainCanvas.setSliceCrosshair({ x : 0, y : 0, z : 0, immediate : false });
    }

    if( zoomLevel === true ) {
      this.zoom( 1 );
    } else if( typeof zoomLevel === "number" ) {
      if( zoomLevel > CONSTANTS.SIDE_CAMERA_MAX_ZOOM ) { zoomLevel = CONSTANTS.SIDE_CAMERA_MAX_ZOOM; }
      if( zoomLevel < 1 ) { zoomLevel = 1; }
      this.zoom( zoomLevel );
    }
  }
  setDimension({ width, height, offsetX, offsetY } = {}) {
    // square unless both are given (a cell of the two-by-two view layout)
    let w = width ?? height,
        h = height ?? width;
    if( w === undefined && offsetX === undefined && offsetY === undefined) {
      return;
    }
    if( w === undefined ) {
      w = h = Math.ceil( this.mainCanvas.side_width );
    }
    if( w <= 10 ) {
      w = 10;
    }
    if( h <= 10 ) {
      h = 10;
    }
    this.$el.style.width = `${w}px`;
    this.$el.style.height = `${h}px`;
    this.$canvas.style.width = '100%';
		this.$canvas.style.height = '100%';

    // `reset()` passes NaN for the default column position; 0 is a real offset
    let _offsetX = Math.round( Number.isFinite( offsetX ) ? offsetX : 0 );
    let _offsetY = Math.round( Number.isFinite( offsetY ) ? offsetY : (this.order * h) );
    if( _offsetX === 0 ) { _offsetX = '0'; } else { _offsetX = `${_offsetX}px`; }
    if( _offsetY === 0 ) { _offsetY = '0'; } else { _offsetY = `${_offsetY}px`; }

    this.$el.style.left = _offsetX;
    this.$el.style.top = _offsetY;

  }

  setFooter( footer ) {
    if(!footer) {
      footer = "";
    }
    this.$footer.innerHTML = footer;
  }

  set radiographic ( value ) {
    let radiographic = value === true ? true : false;
    const viewMode = this.mainCanvas.get_state("sideCameraTrackMainCamera", "canonical");
    if ( viewMode === 'column-row-slice' ) {
      // column row slice should not be inverted
      radiographic = false;
    }

    if( radiographic !== this._radiographic) {
      this._radiographic = radiographic;

      // Radiographic view shows the same slice from its other side (axial from
      // the feet, coronal from the front, sagittal from the right), so the
      // patient's left is on the panel's right. The camera turns half a circle
      // about its up axis: a mirrored projection would reverse the winding of
      // every face, so single-sided objects would show their far side and
      // labels would be culled. `pan()` and `zoom()` read the screen axes
      // from the camera.
      this.camera.position.copy( this.origCameraPosition );
      this.camera.quaternion.copy( this.origCameraQuaternion );
      if( radiographic ) {
        tmpQuaternion.setFromAxisAngle( this.origCameraUp, Math.PI );
        this.camera.position.applyQuaternion( tmpQuaternion );
        this.camera.quaternion.premultiply( tmpQuaternion );
      }
      // this view's light shines from its camera's side
      this.directionalLight.position.copy( this.camera.position );

      // swaps near and far; updates the projection
      this._updateRenderThreshold();
      // the window is measured along the screen axes, which just turned
      this.zoom();

      this.headerTextNeedsUpdate = true;
    }

  }

  get radiographic() {

    return this._radiographic;

  }

  set viewMode ( value ) {

    if( typeof value !== 'string' ) {
      value = 'canonical';
    }

    const oldViewMode = this._viewMode;

    switch (value) {
      case 'column-row-slice':
        this._viewMode = value;
        this.radiographic = false;
        // code
        break;

      case 'line-of-sight':
      case 'snap-to-electrode':
        this._viewMode = value;
        break;

      default:
        this._viewMode = 'canonical';
    }

    if( oldViewMode !== this._viewMode ) {
      this.headerTextNeedsUpdate = true;
    }
  }

  get viewMode() {
    return this._viewMode;
  }

  get headerText () {

    const radiographic = this.radiographic;
    const viewMode = this.viewMode;

    switch ( viewMode ) {
      case 'canonical': {
        switch ( this.type ) {
          case 'coronal':
            return radiographic ? "CORONAL (R=L)" : "CORONAL (R=R)";
            break;
          case 'axial':
            return radiographic ? "AXIAL (R=L)" : "AXIAL (R=R)";
            break;
          case 'sagittal':
            return "SAGITTAL";
            break;
          default:
        }
        break;
      }

      case 'column-row-slice': {
        switch ( this.type ) {
          case 'coronal':
            return "ROW";
            break;
          case 'axial':
            return "COLUMN";
            break;
          case 'sagittal':
            return "SLICE";
            break;
          default:
        }
        break;
      }

      default: {
        switch ( this.type ) {
          case 'coronal':
            return radiographic ? "Normal (Horizontal, Radiographic)" : "Normal (Horizontal)";
            break;
          case 'axial':
            return radiographic ? "Line of Sight (Radiographic)" : "Line of Sight";
            break;
          case 'sagittal':
            return radiographic ? "Normal (Vertical, Radiographic)" : "Normal (Vertical)";
            break;
          default:
        }
      }
    }
  }

  setHeader( header ) {
    if( typeof header === "string" && this._headerText !== header ) {
      this._headerText = header;
      this.$header.innerHTML = this._headerText;
    }
  }

  _calculateCrosshair( event ) {
    const mouseX = event.clientX;
    const mouseY = event.clientY;
    const canvasPosition = this.$canvas.getBoundingClientRect(); // left, top
    const canvasSize = get_element_size( this.$canvas );

    // the crosshair goes exactly where the pointer is (it used to be nudged
    // 1 px left and 2 px up, 1-2 mm at the default zoom)
    const right = event.clientX - canvasPosition.left - canvasSize[0]/2;
    const up = canvasSize[1]/2 + canvasPosition.top - event.clientY;

    this.raiseTop();
    // this.mainCanvas.updateCrosshairGroup();
    this.pan({
      right : right, up : up, unit : "css",
      updateMainCamera : !event.shiftKey
    });
  }


  /**
   * Gives this view the renderer it draws with: a canvas target on the main
   * renderer when that can be shared, otherwise a renderer of its own. Called
   * by `ViewerCanvas` once the main renderer has initialized.
   */
  useRendererInterface( rendererInterface ) {
    this.rendererInterface = rendererInterface;
    this.renderer = rendererInterface.renderer;
    this.rendererInterface.setPixelRatio( this.mainCanvas.pixel_ratio[1] );
    // What a renderer with `alpha: true` clears to by default, and so what
    // these views were cleared to when each had a renderer of its own. The
    // main view clears to the viewer's background color instead.
    this.rendererInterface.setClearColor( this._backgroundColor ?? 0x000000, 0.0 );
    // no CSS size: this canvas fills its panel (`setDimension()` keeps it at
    // 100%), while the drawing buffer stays at `_renderWidth` x `_renderHeight`
    this.rendererInterface.setSize( this._renderWidth, this._renderHeight, false );
  }

  render() {
    if( !this._enabled ) { return; }
    // the renderer throws until it is initialized
    if( !this.mainCanvas.rendererReady ) { return; }

    // whether Radiographic?
    this.viewMode = this.mainCanvas.get_state("sideCameraTrackMainCamera", "canonical");
    this.radiographic = this.mainCanvas.get_state("sideCameraRadiographic", false);

    if( this.headerTextNeedsUpdate ) {
      this.setHeader( this.headerText );
    }

    this.headerTextNeedsUpdate = undefined;

    // Let side slices track camera rotation.
    // The viewer's background color is for the 3D view; the slices sit on this
    // panel's black. Where no slice covers the view (past the volume's outer
    // voxel faces), the scene's background would otherwise show through.
    const scene = this.mainCanvas.scene,
          background = scene.background;
    scene.background = null;
    try {
      this.rendererInterface.render( scene, this.camera );
    } finally {
      scene.background = background;
    }

    // A capture request (see `ViewerCanvas._onCaptureOnce`): the picture just
    // drawn, added to the views of the request the main view also answers
    if( this._lastRendered ) {
      const request = this._lastRendered;
      this._lastRendered = undefined;
      try {
        const dataURI = this.$canvas.toDataURL( "image/png" );
        if( !Array.isArray( request.views ) ) { request.views = []; }
        request.views.push({ canvas : this.$canvas, dataURI : dataURI });
      } catch (e) {
        // left out of `views`: the page copies this canvas itself
      }
    }
  }

  dispose() {
    this.$header.removeEventListener( "dblclick" , this._onDoubleClick );
    this.$zoomIn.removeEventListener( "click" , this._onZoomInClicked );
    this.$zoomIn.removeEventListener( "click" , this._onZoomOutClicked );
    this.$recenter.removeEventListener( "click" , this._onRecenterClicked );
    this.$reset.removeEventListener( "click" , this._onResetClicked );

    this.$canvas.removeEventListener( "mousedown" , this._onMouseDown );
    this.$canvas.removeEventListener( "contextmenu" , this._onContextMenu );
    this.$canvas.removeEventListener( "mouseup" , this._onMouseUp );
    this.$canvas.removeEventListener( "mousemove" , this._onMouseMove );
    this.$canvas.removeEventListener( "wheel" , this._onMouseWheel );

    this._resizeObserver.disconnect();

    this.mainCanvas.$el.removeEventListener(
      "viewerApp.canvas.setVoxelRenderDistance",
      this._onSetVoxelRenderDistance );
    this.mainCanvas.$el.removeEventListener(
      "viewerApp.canvas.setSliceCrosshair",
      this._onSetSliceCrosshair );
    this.mainCanvas.$el.removeEventListener(
      "viewerApp.subject.changed",
      this._onSubjectChanged );

    if( this.rendererInterface ) {
      this.rendererInterface.dispose();
    }
  }

  // currently does nothing but setting to black background. No point to
  // display other colors (?)
  setBackground( color ) {
    color = "#000000";
    this._backgroundColor = color;
    if( this.rendererInterface ) {
      this.rendererInterface.setClearColor( color, 0.0 );
    }
    this.$el.style.backgroundColor = color;
  }


  pan({ right = 0, up = 0, unit = "css", updateMainCamera = true } = {}) {
    //  this.raiseTop();

    // { enabled: true, fullWidth: 256, fullHeight: 256, offsetX: 0, offsetY: 0, width: 256, height: 256 }
    const view = this.camera.view;

    // data is xy coord relative to $canvas
    let depthX, depthY;
    if( unit === "css" ) {
      const canvasSize = get_element_size( this.$canvas );
      depthX = right / canvasSize[0] * view.width;
      depthY = up / canvasSize[1] * view.height;
    } else {
      depthX = right;
      depthY = up;
    }

    let sagittalDepth, coronalDepth, axialDepth;
    let centerCanvas = false;

    // Use the underlying position, because this might happen very fast (before rendering)
    // tmpVec3.copy( this.mainCanvas._crosshairPosition )
    //  .applyQuaternion( tmpQuaternion.copy( this.mainCanvas.crosshairGroup.quaternion ).invert() );

    switch ( this.type ) {
      case 'coronal':
        centerCanvas = ["sagittal", "axial"];
        break;
      case 'axial':
        centerCanvas = ["sagittal", "coronal"];
        break;
      case 'sagittal':
        centerCanvas = ["coronal", "axial"];
        break;
      default:
        throw 'SideCanvas: type must be coronal, sagittal, or axial';
    }

    const halfMarginWidth = (view.fullWidth - view.width) / 2.0;
    const halfMarginHeight = (view.fullHeight - view.height) / 2.0;
    // the window before the move: moving the crosshair below re-zooms a panel
    // at zoom 1 (`_onSetSliceCrosshair`), this one included
    const offsetX = view.offsetX,
          offsetY = view.offsetY;
    const centerOffsetHoriz = offsetX - halfMarginWidth;
    const centerOffsetVerti = offsetY - halfMarginHeight;

    // Shift: the crosshair stays, and the image moves to put it under the pointer
    let newOffsetX = halfMarginWidth - depthX,
        newOffsetY = halfMarginHeight + depthY;

    // update slice depths
    if( updateMainCamera ) {
      const crosshair = this.mainCanvas._crosshairPosition;
      tmpVec3Alt.copy( crosshair );

      // the new crosshair in mm right of (x) and above (y) the current one on
      // screen, then along this camera's screen axes (turned in radiographic view)
      tmpVec3.set( centerOffsetHoriz + depthX, depthY - centerOffsetVerti, 0 )
        .applyQuaternion( this.camera.quaternion )
        .applyQuaternion( this.mainCanvas.crosshairGroup.quaternion )
        .add( crosshair );

      this.mainCanvas.setSliceCrosshair({
        x : tmpVec3.x,
        y : tmpVec3.y,
        z : tmpVec3.z,
        immediate : false,
        centerCrosshair : centerCanvas
      });

      // The camera rides on the crosshair, so moving the window back by as far
      // as the crosshair went keeps the image still. Past the edge of the
      // 256 mm field that is less than the pointer moved: `setSliceCrosshair`
      // stops the crosshair there
      tmpVec3.subVectors( crosshair, tmpVec3Alt )
        .applyQuaternion( tmpQuaternion.copy( this.mainCanvas.crosshairGroup.quaternion ).invert() )
        .applyQuaternion( tmpQuaternion.copy( this.camera.quaternion ).invert() );
      newOffsetX = offsetX - tmpVec3.x;
      newOffsetY = offsetY + tmpVec3.y;
    }

    this.camera.setViewOffset(
      view.fullWidth,
      view.fullHeight,
      newOffsetX,
      newOffsetY,
      view.width,
      view.height
    );

    // console.log(`x: ${depthX}, y: ${depthY} of [${canvasSize[0]}, ${canvasSize[1]}]`);
    // console.log(`x: ${sagittalDepth}, y: ${coronalDepth}, z: ${axialDepth}`);

    // const tmpVec32 = tmpVec3Alt.copy( tmpVec3 );

    this.mainCanvas.needsUpdate = true;
  }

  constructor ( mainCanvas, type = "coronal" ) {

    this.type = type;
    switch ( this.type ) {
      case 'coronal':
        this.order = 2;
        break;
      case 'axial':
        this.order = 0;
        break;
      case 'sagittal':
        this.order = 1;
        break;
      default:
        throw 'SideCanvas: type must be coronal, sagittal, or axial';
    }

    this.mainCanvas = mainCanvas;
    this.zoomLevel = 1;
    this.pixelRatio = this.mainCanvas.pixel_ratio[1];
    this._radiographic = false;
    this._viewMode = 'canonical';
    this._renderThreshold = { near: 2.0, far: 2.0 };

    this._enabled = true;
    this._lookAt = new Vector3( 0, 0, 0 );
    this._container_id = mainCanvas.container_id;
    const _w = this.mainCanvas.client_width ?? 256;
    const _h = this.mainCanvas.client_height ?? 256;
    // the drawing buffer's size before the pixel ratio; `_onResize` keeps it
    // at the panel's shape
    this._renderWidth = 256;
    this._renderHeight = 256;
    this._canvasHeight = this._renderHeight * this.mainCanvas.pixel_ratio[1];
    // half the camera's full view in mm, 128 across the panel's shorter side;
    // `_onResize` widens the longer side
    this._halfWidth = 128;
    this._halfHeight = 128;

    this.$el = document.createElement('div');
    this.$el.id = this._container_id + '__' + type;
    this.$el.style.display = 'none';
    this.$el.className = 'THREEBRAIN-SIDE resizable';
    this.$el.style.zIndex = this.order;
    this.$el.style.backgroundColor = '#000000';
    this.$el.style.top = ( this.order * this.mainCanvas.side_width ) + 'px';

    // Make header
    this.$header = document.createElement('div');
    this.$header.innerHTML = "";
    this.$header.className = 'THREEBRAIN-SIDE-HEADER';
    this.$header.id = this._container_id + '__' + type + 'header';

    // force headers to update at render stage
    this.headerTextNeedsUpdate = true;
    this.setHeader();
    this.$el.appendChild( this.$header );

    // Add side canvas element
    this.$canvas = document.createElement('canvas');
    this.$canvas.width = this._canvasHeight;
    this.$canvas.height = this._canvasHeight;
    this.$canvas.style.width = '100%';
		this.$canvas.style.height = '100%';
		this.$canvas.style.position = 'absolute';
		this.$el.appendChild( this.$canvas );

		// Add footer
		this.$footer = document.createElement('div');
    this.$footer.innerText = "";
    this.$footer.className = 'THREEBRAIN-SIDE-FOOTER';
    this.$footer.id = this._container_id + '__' + type + 'footer';
    this.$el.appendChild( this.$footer );

		// How this view draws is settled by `ViewerCanvas` once the main renderer
		// has initialized and its backend is known; until then there is nothing to
		// draw with, and `render()` returns early on `rendererReady`.
		this.rendererInterface = null;
		this.renderer = null;

		// Add widgets
		// zoom in tool
		this.$zoomIn = document.createElement('div');
		this.$zoomIn.className = 'zoom-tool';
		this.$zoomIn.style.top = '23px'; // for header
		this.$zoomIn.innerText = '+';
		this.$el.appendChild( this.$zoomIn );

		// zoom out tool
    this.$zoomOut = document.createElement('div');
		this.$zoomOut.className = 'zoom-tool';
		this.$zoomOut.style.top = '50px'; // header + $zoomIn
		this.$zoomOut.innerText = '-';
		this.$el.appendChild( this.$zoomOut );

		// toggle pan (translate) tool
		this.$recenter = document.createElement('div');
		this.$recenter.className = 'zoom-tool';
		this.$recenter.style.top = '77px'; // header + $zoomIn + $zoomOut
		this.$recenter.innerText = 'C';
		this.$el.appendChild( this.$recenter );


		this.$reset = document.createElement('div');
		this.$reset.className = 'zoom-tool';
		this.$reset.style.top = '104px'; // header + $zoomIn + $zoomOut + $recenter
		this.$reset.innerText = '0';
		this.$el.appendChild( this.$reset );

		// Add resize anchors to bottom-right
		this.$resizeWrapper = document.createElement('div');
		this.$resizeWrapper.className = 'resizers';
		const $resizeAnchor = document.createElement('div');
		$resizeAnchor.className = 'resizer bottom-right';
		this.$resizeWrapper.appendChild( $resizeAnchor );
		this.$el.appendChild( this.$resizeWrapper );

		// make sure z-index is set so overlay canvas is underneath
		this.zIndex = 0;

		this._locked = false;

		// Make header draggable within viewer
    makeDraggable( this.$el, this.$header, undefined, () => {
      this.raiseTop();
    }, () => !this._locked );


    // Make $el resizable, keep current width and height
    makeResizable( this.$el, true );

    // The drawing buffer follows the panel's size, however it was changed
    // (a view layout, the resize corner, a reset), so a large panel is not an
    // upscaled small picture. It never drops below the 256 px it always had.
    this._resizeObserver = new ResizeObserver( this._onResize );
    this._resizeObserver.observe( this.$el );


    // remembers rotation
    this.quaternion = new Quaternion();

    // --------------- Register 3js objects -------------
    // Add OrthographicCamera

    // need to see ranges from +- 128 * sqrt(3) ~= +-222
    // The distance to origin is 500, hence the render range is:
    //  near = 500 - 222 = 278
    //  far  = 500 + 222 = 722
    this.camera = new OrthographicCamera( -128, 128, 128, -128, 1, 1000 );
    this.camera.setViewOffset( 256, 256, 0, 0, 256, 256 );
		this.camera.layers.enable( CONSTANTS.LAYER_USER_ALL_CAMERA_1 );
		this.camera.layers.enable( CONSTANTS.LAYER_USER_ALL_SIDE_CAMERAS_4 );
		this.camera.layers.enable( 5 );
		this.camera.layers.enable( 6 );
		this.camera.layers.enable( 7 );
		this.camera.layers.enable( CONSTANTS.LAYER_SYS_ALL_SIDE_CAMERAS_13 );

		// Side light is needed so that side views are visible.
		this.directionalLight = new DirectionalLight(
		  CONSTANTS.LIGHTS.DIRECTIONAL.COLOR,
      CONSTANTS.LIGHTS.DIRECTIONAL.INTENSITY
		);

		switch ( this.type ) {
      case 'coronal':
        this.camera.position.fromArray( [0, -500, 0] );
        this.camera.up.set( 0, 0, 1 );
        this.camera.layers.enable( CONSTANTS.LAYER_SYS_CORONAL_9 );
        this.directionalLight.position.fromArray([0, -500, 0]); // set direction from P to A
        this.directionalLight.layers.set( CONSTANTS.LAYER_SYS_CORONAL_9 );
        break;
      case 'axial':
        this.camera.position.fromArray( [0, 0, 500] );
        this.camera.up.set( 0, 1, 0 );
        this.camera.layers.enable( CONSTANTS.LAYER_SYS_AXIAL_10 );
        this.directionalLight.position.fromArray([0, 0, 500]); // set direction from I to S
        this.directionalLight.layers.set( CONSTANTS.LAYER_SYS_AXIAL_10 );
        break;
      case 'sagittal':
        this.camera.position.fromArray( [-500, 0, 0] );
        this.camera.up.set( 0, 0, 1 );
        this.camera.layers.enable( CONSTANTS.LAYER_SYS_SAGITTAL_11 );
        this.directionalLight.position.fromArray([-500, 0, 0]); // set direction from L to R
        this.directionalLight.layers.set( CONSTANTS.LAYER_SYS_SAGITTAL_11 );
        break;
      default:
        throw 'SideCanvas: type must be coronal, sagittal, or axial';
    }

    this._lookAt.copy( this.mainCanvas.crosshairGroup.position );
    this.camera.lookAt( this._lookAt );
    this.camera.aspect = 1;
    // Backup position
    this.origCameraPosition = this.camera.position.clone();
    this.origCameraUp = this.camera.up.clone();
    this.origCameraQuaternion = this.camera.quaternion.clone();
    // this.camera.add( this.directionalLight );

    // this.mainCanvas.add_to_scene( this.camera, true );
    // this.mainCanvas.add_to_scene( this.directionalLight, true );
    this.mainCanvas.crosshairGroup.add( this.camera );
    this.mainCanvas.crosshairGroup.add( this.directionalLight );
    this.camera.updateProjectionMatrix();
    this.mainCanvas.wrapper_canvas.appendChild( this.$el );


    // ---- Bind events --------------------------------------------------------
    // double-click on header to reset position
    this.$header.addEventListener( "dblclick" , this._onDoubleClick );
    this.$zoomIn.addEventListener( "click" , this._onZoomInClicked );
    this.$zoomOut.addEventListener( "click" , this._onZoomOutClicked );
    this.$recenter.addEventListener( "click" , this._onRecenterClicked );
    this.$reset.addEventListener( "click" , this._onResetClicked );

    this.$canvas.addEventListener( "mousedown" , this._onMouseDown );
    this.$canvas.addEventListener( "contextmenu" , this._onContextMenu );
    this.$canvas.addEventListener( "mouseup" , this._onMouseUp );
    this.$canvas.addEventListener( "mousemove" , this._onMouseMove );
    this.$canvas.addEventListener( "wheel" , this._onMouseWheel );

    this.mainCanvas.$el.addEventListener(
      "viewerApp.canvas.setVoxelRenderDistance",
      this._onSetVoxelRenderDistance );
    this.mainCanvas.$el.addEventListener(
      "viewerApp.canvas.setSliceCrosshair",
      this._onSetSliceCrosshair );
    this.mainCanvas.$el.addEventListener(
      "viewerApp.subject.changed",
      this._onSubjectChanged );
  }

  _onResetClicked = () => {
	  this.$canvas.style.top = '0';
    this.$canvas.style.left = '0';
	  this.zoom( 1 );
	}

  _onMouseDown = ( evt ) => {
    evt.preventDefault();
    this._focused = true;
    this._calculateCrosshair( evt );
  }

  _onContextMenu = ( evt ) => {
    evt.preventDefault();
  }

  _onMouseUp = ( evt ) => {
    evt.preventDefault();
    this._focused = false;
  }

  _onMouseMove = ( evt ) => {
    if( !this._focused ) { return; }
    evt.preventDefault();
    this._calculateCrosshair( evt );
  }

  _onMouseWheel = ( evt ) => {
    evt.preventDefault();

    if( !evt.deltaY ) { return; }

    // Adjust brightness
    if( evt.shiftKey ) {
      const brightness = this.mainCanvas.get_state("sliceBrightness", 0.0) + evt.deltaY * 0.01;
      this.mainCanvas.setControllerValue ({
        name: "Slice Brightness",
        value: brightness,
        immediate: false
      });
      this.mainCanvas.set_state("sliceBrightness", brightness);
      this.mainCanvas.needsUpdate = true;
      return;
    }

    // Adjust contrast
    if( evt.ctrlKey || evt.altKey ) {
      const contrast = this.mainCanvas.get_state("sliceContrast", 0.0) + evt.deltaY * 0.01;
      this.mainCanvas.setControllerValue ({
        name: "Slice Contrast",
        value: contrast,
        immediate: false
      });
      this.mainCanvas.set_state("sliceContrast", contrast);
      this.mainCanvas.needsUpdate = true;
      return;
    }

    const delta = evt.deltaY * 0.03;

    tmpVec3.set(0, 0, 0);
    // tmpVec3.copy( this.mainCanvas._crosshairPosition )
    //  .applyQuaternion( tmpQuaternion.copy( this.mainCanvas.crosshairGroup.quaternion ).invert() );

    let centerCrosshair;

    switch (this.type) {
      case 'sagittal':
        tmpVec3.x += delta;
        centerCrosshair = ["coronal", "axial"]
        break;
      case 'coronal':
        tmpVec3.y += delta;
        centerCrosshair = ["sagittal", "axial"]
        break;
      case 'axial':
        tmpVec3.z += delta;
        centerCrosshair = ["coronal", "sagittal"]
        break;
      default:
        // code
    }
    tmpVec3.applyQuaternion( this.mainCanvas.crosshairGroup.quaternion )
      .add( this.mainCanvas._crosshairPosition );

    this.mainCanvas.setSliceCrosshair({
      x : tmpVec3.x,
      y : tmpVec3.y,
      z : tmpVec3.z,
      centerCrosshair : centerCrosshair
    });

  }

  _onRecenterClicked = () => {
    this.zoom();
  }

  _onZoomOutClicked = () => {
    this.zoomOut();
  }

  _onZoomInClicked = () => {
	  this.zoomIn();
  }
  _onDoubleClick = () => {
    if( this._locked ) { return; }
    this.reset({ zoomLevel : false, position : true, size : true })
  }

  _onResize = ( entries ) => {
    const { width, height } = entries[ entries.length - 1 ].contentRect;
    // a hidden panel measures 0 x 0; it keeps what it had
    if( !( width > 0 && height > 0 ) ) { return; }

    // The camera keeps 1 mm per view unit and shows the 256 mm field across
    // the panel's shorter side, so a panel that is not square sees further
    // along its longer side instead of stretching the anatomy
    const halfWidth = 128 * Math.max( 1, width / height ),
          halfHeight = 128 * Math.max( 1, height / width );
    if( halfWidth !== this._halfWidth || halfHeight !== this._halfHeight ) {
      this._halfWidth = halfWidth;
      this._halfHeight = halfHeight;
      this.camera.left = -halfWidth;
      this.camera.right = halfWidth;
      this.camera.top = halfHeight;
      this.camera.bottom = -halfHeight;
      this.camera.view.fullWidth = 2 * halfWidth;
      this.camera.view.fullHeight = 2 * halfHeight;
      // the window again at the current zoom level; updates the projection
      this.zoom();
    }

    // The drawing buffer has the panel's shape, so a large panel is not an
    // upscaled small picture; its shorter side never drops below the 256 px
    // it always had
    const scale = Math.max( 1, 256 / Math.min( width, height ) ),
          renderWidth = Math.round( width * scale ),
          renderHeight = Math.round( height * scale );
    if( renderWidth === this._renderWidth && renderHeight === this._renderHeight ) { return; }
    this._renderWidth = renderWidth;
    this._renderHeight = renderHeight;
    // before the renderer is ready, `useRendererInterface()` picks the size up
    if( this.rendererInterface ) {
      this.rendererInterface.setSize( renderWidth, renderHeight, false );
      this.mainCanvas.needsUpdate = true;
    }
  }

  _onSetVoxelRenderDistance = ( event ) => {
    if( event.detail.distance && typeof event.detail.distance === "object" ) {
      this._updateRenderThreshold( event.detail.distance );
    }
  }
  _onSetSliceCrosshair = ( event ) => {
    if( !event.detail || typeof event.detail !== "object" ) { return; }

    this.setFooter( event.detail.text ?? "" );

    // The camera rides on the crosshair, so the window follows every move: at
    // zoom 1 the whole field stays centered (see `zoom()`); a panel zoomed in
    // re-centers when the move asks it to
    if(
      this.zoomLevel === 1 ||
      event.detail.center === true ||
      (
        Array.isArray( event.detail.center ) &&
        event.detail.center.includes( this.type )
      )
    ) {
      this.zoom();
    }

    /*data : {
        x : x, y : y, z : z,
        text : crosshairText,
        center: centerCrosshair
      },*/
  }

  // `switch_subject` changes the volume (`Voxel Type`) and the MRI slices the
  // footer reads, without moving the crosshair
  _onSubjectChanged = () => {
    this.setFooter( this.mainCanvas.getCrosshairText() );
  }

}

export{ SideCanvas };
