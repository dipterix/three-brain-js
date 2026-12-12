import { Matrix4, Vector3 } from 'three';
import { asArray } from '../utils/asArray.js';
import { bytesToBase64 } from '../utils/base64.js';
import { normalizeImageName } from '../utils/normalizeImageName.js';
import { collectViewerDocument } from './exportViewerHTML.js';

/**
 * "Download NiiVue Document (NVD)": what the viewer shows, as a NiiVue
 * document, the `ExportDocumentData` of niivue 0.69.0 as plain JSON, which
 * NiiVue opens (`NVDocument.loadFromFile`, then `Niivue.loadDocument`). Every
 * field is present. `core/ViewerDocument.js` lists what goes where:
 *
 * - images: the volume files as they are, the slice volume first (NiiVue's
 *   background), then the scene's other volumes (shown, or at opacity 0), then
 *   the dropped volumes with their rows;
 * - meshes: surfaces and electrode shafts as vertices and triangles, dropped
 *   streamlines as fibers;
 * - connectomes: one per subject, a node per electrode contact;
 * - the camera, crosshair, slice zoom, background color, layout and ruler;
 * - the viewer's own document, without the file bytes, as `customData`.
 *
 * NiiVue works in scanner RAS: coordinates go from the viewer's world (the
 * target subject's tkrRAS) through that subject's `tkrRAS_Scanner`.
 */

// NiiVue's `SLICE_TYPE` and `SHOW_RENDER` values
const SLICE_TYPE = { AXIAL : 0, MULTIPLANAR : 3, RENDER : 4 };
const SHOW_RENDER_ALWAYS = 1;
// the volume files NiiVue reads, by their extension
const VOLUME_FILE = /\.(nii|nii\.gz|mgz|mgh)$/i;
// vertices and nodes to 1e-4 mm, which keeps the file small
const round = ( v ) => Math.round( v * 1e4 ) / 1e4;
// The document is one JSON text, as NiiVue reads it, and a browser holds a text
// only so long (Chrome: about 512 MB); a `RangeError` building it says this
const TOO_LARGE = "the NiiVue document is too large for one text in this browser";

/**
 * The NiiVue document, as a `Blob`.
 * @param {ViewerApp} app - the viewer
 * @param {object} [options]
 * @param {function} [options.onProgress] - called with a message and a
 *   percentage as the work goes on
 * @returns {Promise<{ blob: Blob, title: string }>}
 */
async function exportNVDocument( app, { onProgress = () => {} } = {} ) {
  const canvas = app.canvas;
  const { title, doc, blocks, config } = await collectViewerDocument( app, { onProgress, worker : false } );
  const blobOf = new Map( blocks.map(( { key, blob } ) => [ key, blob ] ) );
  const rows = doc.state.controllers ?? {};

  // the viewer's world to scanner RAS
  let tkrToScanner = new Matrix4();
  try {
    tkrToScanner = canvas.getTransforms( canvas.get_state( "target_subject" ) ).tkrRAS_Scanner.clone();
  } catch (e) {}

  // whether an object is drawn: it and every object it hangs from
  const shown = ( object ) => {
    for( let o = object; o; o = o.parent ) {
      if( !o.visible ) { return false; }
    }
    return true;
  };
  // a three.js color as NiiVue's RGBA in 0-255, in sRGB as the rows show it
  const rgba255 = ( color ) => {
    const hex = color && color.isColor ? color.getHex() : 0xffffff;
    return [ ( hex >> 16 ) & 255, ( hex >> 8 ) & 255, hex & 255, 255 ];
  };
  // the scene file of a volume: the `volume_data` of its group
  const volumePath = ( inst ) => {
    const groupName = inst._params?.group?.group_name;
    const group = asArray( config.groups ).find(( g ) => g && g.name === groupName );
    const fileName = group?.group_data?.volume_data?.file_name;
    if( typeof fileName !== "string" ) { return null; }
    return ( group.cache_name + "/" + fileName ).replaceAll( /[\\\/]+/g, "/" );
  };

  // ---- Volumes: the files as they are, the slice volume first
  onProgress( "Adding the volumes...", 40 );
  const slice = canvas.get_state( "activeSliceInstance" );
  const backgroundPath = slice && slice.isDataCube ? volumePath( slice ) : null;
  const shownVolumes = new Set();
  canvas.threebrain_instances.forEach(( inst ) => {
    if( inst.isDataCube2 && inst.object?.isObject3D && shown( inst.object ) ) {
      const path = volumePath( inst );
      if( path ) { shownVolumes.add( path ); }
    }
  });
  const images = [];
  const sceneFiles = doc.scene.base.files;
  for( let path in sceneFiles ) {
    if( !VOLUME_FILE.test( path ) ) { continue; }
    const image = {
      id      : sceneFiles[ path ],
      options : {
        name     : doc.assets[ sceneFiles[ path ] ].name,
        colormap : "gray",
        opacity  : path === backgroundPath || shownVolumes.has( path ) ? 1 : 0,
      },
    };
    if( path === backgroundPath ) {
      images.unshift( image );
    } else {
      images.push( image );
    }
  }
  // dropped volumes, with their rows (`<row> - <normalizeImageName(name)>`)
  for( let layer of asArray( doc.layers ) ) {
    const asset = doc.assets[ layer.asset ];
    if( !asset || !asArray( layer.handlers ).includes( "VolumeHandler" ) ||
        !VOLUME_FILE.test( asset.name ) ) { continue; }
    const name = normalizeImageName( asset.name );
    const options = {
      name     : asset.name,
      // label colors are not carried: a label volume goes in gray
      colormap : rows[ `Color Mode - ${ name }` ] === "discrete" ? "gray" : "warm",
      opacity  : rows[ `Visibility - ${ name }` ] === "hidden" ? 0 : ( rows[ `Opacity - ${ name }` ] ?? 1 ),
    };
    if( typeof rows[ `Clipping Min - ${ name }` ] === "number" ) {
      options.cal_min = rows[ `Clipping Min - ${ name }` ];
    }
    if( typeof rows[ `Clipping Max - ${ name }` ] === "number" ) {
      options.cal_max = rows[ `Clipping Max - ${ name }` ];
    }
    images.push({ id : layer.asset, options });
  }
  const encodedImageBlobs = [];
  for( let { id } of images ) {
    const bytes = new Uint8Array( await blobOf.get( doc.assets[ id ].src ).arrayBuffer() );
    try {
      encodedImageBlobs.push( bytesToBase64( bytes ) );
    } catch (e) {
      throw e instanceof RangeError ? new Error( `${ TOO_LARGE } (${ e.message })` ) : e;
    }
  }

  // ---- The crosshair, as NiiVue keeps it: a fraction of its background's box
  // (its `mm2frac`: the volume turned to RAS axes, obliqueness left out)
  const crosshair = canvas.crosshairGroup.position.clone().applyMatrix4( tkrToScanner );
  let crosshairPos = [ 0.5, 0.5, 0.5 ];
  if( backgroundPath && slice.world2UnderlayVoxel && slice.cubeShape ) {
    // voxel index to scanner RAS, column-major: `a[ column * 4 + row ]`
    const vox2scanner = slice.world2UnderlayVoxel.clone().invert().premultiply( tkrToScanner );
    const a = vox2scanner.elements;
    const abs = ( row, column ) => Math.abs( a[ column * 4 + row ] );
    const shape = slice.cubeShape.toArray();
    // the RAS axis each voxel axis runs along most (NiiVue's `calculateRAS`)
    const axis = [ 0, 0, 0 ];
    if( abs( 1, 0 ) > abs( 0, 0 ) ) { axis[ 0 ] = 1; }
    if( abs( 2, 0 ) > abs( 0, 0 ) && abs( 2, 0 ) > abs( 1, 0 ) ) { axis[ 0 ] = 2; }
    if( axis[ 0 ] === 0 ) {
      axis[ 1 ] = abs( 1, 1 ) > abs( 2, 1 ) ? 1 : 2;
    } else if( axis[ 0 ] === 1 ) {
      axis[ 1 ] = abs( 0, 1 ) > abs( 2, 1 ) ? 0 : 2;
    } else {
      axis[ 1 ] = abs( 0, 1 ) > abs( 1, 1 ) ? 0 : 1;
    }
    axis[ 2 ] = 3 - axis[ 0 ] - axis[ 1 ];
    // the voxel at scanner RAS (0, 0, 0)
    const origin = new Vector3().applyMatrix4( vox2scanner.clone().invert() ).toArray();
    const mm = crosshair.toArray();
    crosshairPos = [ 0, 1, 2 ].map(( ras ) => {
      const k = axis.indexOf( ras );
      const size = shape[ k ];
      const spacing = Math.hypot( a[ k * 4 ], a[ k * 4 + 1 ], a[ k * 4 + 2 ] );
      // counted along the RAS axis: from the other end when the voxels run back
      const originRAS = a[ k * 4 + ras ] < 0 ? size - 1 - origin[ k ] : origin[ k ];
      return ( mm[ ras ] / spacing + originRAS + 0.5 ) / size;
    });
  }

  // ---- Meshes: surfaces and electrode shafts as vertices and triangles,
  // streamlines as fibers; and the electrodes' contacts, per subject
  onProgress( "Adding the surfaces and electrodes...", 60 );
  const meshes = [];
  const nodesBySubject = new Map();
  const toScanner = new Matrix4(), point = new Vector3();
  canvas.threebrain_instances.forEach(( inst, name ) => {
    const object = inst.object;
    // a slice volume's `object` is a list of meshes
    if( !object || !object.isObject3D ) { return; }
    object.updateMatrixWorld( true );
    toScanner.multiplyMatrices( tkrToScanner, object.matrixWorld );

    if( inst.isFreeMesh || inst.isElectrodePrototype ) {
      const geometry = object.geometry;
      const position = geometry?.attributes?.position;
      if( !position ) { return; }
      const pts = new Array( position.count * 3 );
      for( let i = 0; i < position.count; i++ ) {
        point.fromBufferAttribute( position, i ).applyMatrix4( toScanner );
        pts[ i * 3 ] = round( point.x );
        pts[ i * 3 + 1 ] = round( point.y );
        pts[ i * 3 + 2 ] = round( point.z );
      }
      const material = inst.isFreeMesh ? object.material : inst._material;
      meshes.push({
        name            : name,
        pts             : pts,
        tris            : geometry.index ? Array.from( geometry.index.array ) :
                            Array.from({ length : position.count }, ( _, i ) => i ),
        rgba255         : rgba255( inst.isFreeMesh ? inst._materialColor : material?.color ),
        opacity         : material?.opacity ?? 1,
        visible         : shown( object ),
        layers          : [],
        meshShaderIndex : 0,
      });
    }

    if( inst.isStreamline && inst._fiber ) {
      const points = inst._fiber.points;
      const count = Math.floor( points.length / 3 );
      const pts = new Array( count * 3 );
      for( let i = 0; i < count; i++ ) {
        point.set( points[ i * 3 ], points[ i * 3 + 1 ], points[ i * 3 + 2 ] ).applyMatrix4( toScanner );
        pts[ i * 3 ] = round( point.x );
        pts[ i * 3 + 1 ] = round( point.y );
        pts[ i * 3 + 2 ] = round( point.z );
      }
      // where each streamline starts, then the end
      const offsetPt0 = Array.from( inst._fiber.pointOffset );
      if( offsetPt0[ 0 ] !== 0 ) { offsetPt0.unshift( 0 ); }
      meshes.push({
        name            : name,
        pts             : pts,
        tris            : [],
        offsetPt0       : offsetPt0,
        rgba255         : rgba255( object.material?.color ),
        opacity         : object.material?.opacity ?? 1,
        visible         : shown( object ),
        layers          : [],
        meshShaderIndex : 0,
        // the viewer draws a file's streamlines in its one color
        fiberColor      : "Fixed",
        fiberDither     : 0,
        fiberRadius     : 0,
      });
    }

    if( inst.isElectrode ) {
      const subject = inst.subject_code ?? "";
      if( !nodesBySubject.has( subject ) ) { nodesBySubject.set( subject, [] ); }
      const nodes = nodesBySubject.get( subject );
      const contacts = Array.isArray( inst.contactCenter ) && inst.contactCenter.length ?
        inst.contactCenter : [ null ];
      // a contact's name: its shaft's label prefix and its place on the shaft,
      // or the electrode's label (`<subject>, <number> - <label>`)
      const label = /^[^,]*, \S+ - (.+)$/.exec( name )?.[ 1 ] ?? name;
      const prefix = inst._additionalInfo?.label_prefix || label;
      // NiiVue leaves out a node of size 0: the contacts of a hidden electrode
      const visible = shown( object );
      contacts.forEach(( contact, index ) => {
        point.set( 0, 0, 0 );
        if( contact ) { point.copy( contact ); }
        point.applyMatrix4( toScanner );
        // the radius as drawn (`focusContactFromWorld`)
        const own = contact?.radius ?? 1.0;
        const chosen = inst._contactRadius?.[ index ];
        const radius = typeof chosen === "number" && !isNaN( chosen ) ?
          ( inst._contactRadiusRelative ? own * chosen : chosen ) : own;
        nodes.push({
          name       : contacts.length > 1 ? `${ prefix }${ index + 1 }` : label,
          x          : round( point.x ),
          y          : round( point.y ),
          z          : round( point.z ),
          colorValue : 1,
          sizeValue  : visible ? radius : 0,
        });
      });
    }
  });

  // one color for every contact; NiiVue draws a node of radius
  // `sizeValue * nodeScale`, colored by `colorValue` along `nodeColormap`
  const connectomes = [];
  nodesBySubject.forEach(( nodes, subject ) => {
    const names = new Set();
    nodes.forEach(( node ) => {
      let unique = node.name;
      for( let n = 2; names.has( unique ); n++ ) { unique = `${ node.name } (${ n })`; }
      names.add( unique );
      node.name = unique;
    });
    connectomes.push( JSON.stringify({
      name                 : `${ subject } contacts`,
      nodeColormap         : "red",
      nodeColormapNegative : "winter",
      nodeMinColor         : 0,
      nodeMaxColor         : 1,
      nodeScale            : 1,
      edgeColormap         : "warm",
      edgeColormapNegative : "winter",
      edgeMin              : 2,
      edgeMax              : 6,
      edgeScale            : 1,
      legendLineThickness  : 0,
      showLegend           : false,
      nodes                : nodes,
      edges                : [],
    }) );
  });

  // ---- The view. NiiVue's 3D camera: azimuth 0 looks from posterior, 90
  // from left, 180 from anterior, 270 from right; elevation 90 from above
  onProgress( "Adding the view...", 90 );
  const camera = doc.state.camera;
  const direction = new Vector3(
    camera.position.x - camera.target.x,
    camera.position.y - camera.target.y,
    camera.position.z - camera.target.z
  ).transformDirection( tkrToScanner );
  const sliceZoom = Object.values( doc.state.sliceZoom ?? {} ).filter(( v ) => typeof v === "number" );
  const sceneData = {
    gamma                  : 1,
    azimuth                : ( Math.atan2( -direction.x, -direction.y ) * 180 / Math.PI + 360 ) % 360,
    elevation              : Math.asin( Math.max( -1, Math.min( 1, direction.z ) ) ) * 180 / Math.PI,
    crosshairPos           : crosshairPos,
    // no clip plane
    clipPlanes             : [ [ 0, 0, 0, 0 ] ],
    clipPlaneDepthAziElevs : [ [ 2, 0, 0 ] ],
    volScaleMultiplier     : camera.zoom,
    // NiiVue zooms every slice panel alike
    pan2Dxyzmm             : [ 0, 0, 0, sliceZoom.length ? Math.max( ...sliceZoom ) : 1 ],
  };

  const hex = rows[ "Background Color" ];
  const opts = {
    backColor             : typeof hex === "string" && /^#[0-9a-f]{6}$/i.test( hex ) ?
      [ 1, 3, 5 ].map(( i ) => parseInt( hex.slice( i, i + 2 ), 16 ) / 255 ).concat( 1 ) :
      [ 0, 0, 0, 1 ],
    // the slice panels and the 3D view, or the 3D view alone
    sliceType             : canvas.sideCanvasEnabled && images.length ? SLICE_TYPE.MULTIPLANAR : SLICE_TYPE.RENDER,
    multiplanarShowRender : SHOW_RENDER_ALWAYS,
    // a slice panel shows the surfaces within 0.5 mm of its slice, close to
    // the cross-sections the viewer draws; NiiVue's default draws them whole,
    // over the image
    meshThicknessOn2D     : 0.5,
  };

  // the ruler: each segment a measurement, each two segments an angle, shown on
  // the axial slice through the crosshair (NiiVue draws them on a slice)
  const knots = asArray( doc.state.ruler ).map(( p ) => new Vector3().fromArray( p ).applyMatrix4( tkrToScanner ) );
  const onSlice = { sliceIndex : 0, sliceType : SLICE_TYPE.AXIAL, slicePosition : crosshairPos[ 2 ] };
  const completedMeasurements = [], completedAngles = [];
  for( let i = 0; i + 1 < knots.length; i++ ) {
    completedMeasurements.push({
      startMM  : knots[ i ].toArray(),
      endMM    : knots[ i + 1 ].toArray(),
      distance : knots[ i ].distanceTo( knots[ i + 1 ] ),
      ...onSlice,
    });
  }
  for( let i = 0; i + 2 < knots.length; i++ ) {
    const first = knots[ i ].clone().sub( knots[ i + 1 ] );
    const second = knots[ i + 2 ].clone().sub( knots[ i + 1 ] );
    completedAngles.push({
      firstLineMM  : { start : knots[ i ].toArray(), end : knots[ i + 1 ].toArray() },
      secondLineMM : { start : knots[ i + 1 ].toArray(), end : knots[ i + 2 ].toArray() },
      angle        : first.angleTo( second ) * 180 / Math.PI,
      ...onSlice,
    });
  }

  // ---- The viewer's own document, without the file bytes
  const custom = { ...doc, assets : {} };
  for( let id in doc.assets ) {
    const { src, data, ...asset } = doc.assets[ id ];
    custom.assets[ id ] = asset;
  }

  let text;
  try {
    const nvd = {
      title                 : title,
      opts                  : opts,
      sceneData             : sceneData,
      imageOptionsArray     : images.map(( image ) => image.options ),
      imageOptionsMap       : {},
      meshOptionsArray      : [],
      labels                : [],
      completedMeasurements : completedMeasurements,
      completedAngles       : completedAngles,
      connectomes           : connectomes,
      encodedDrawingBlob    : "",
      previewImageDataURL   : doc.preview ?? "",
      customData            : JSON.stringify( custom ),
      encodedImageBlobs     : encodedImageBlobs,
      meshesString          : JSON.stringify( meshes ),
    };
    text = JSON.stringify( nvd );
  } catch (e) {
    throw e instanceof RangeError ? new Error( `${ TOO_LARGE } (${ e.message })` ) : e;
  }
  onProgress( "Done.", 100 );

  return { blob : new Blob( [ text ], { type : "application/json" } ), title };
}

export { exportNVDocument };
