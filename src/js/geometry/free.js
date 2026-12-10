import { AbstractThreeBrainObject } from './abstract.js';
import { DoubleSide, FrontSide, BufferAttribute, DataTexture, NearestFilter,
         LinearFilter, RGBAFormat, UnsignedByteType, Vector3, Matrix4,
         BufferGeometry, Mesh, Data3DTexture, Color, Vector4 } from 'three';
import { CONSTANTS } from '../core/constants.js';
import { to_array, min2, sub2, setShaderProperty } from '../utils.js';
import { asArray } from '../utility/asArray.js';
import {
  SurfacePhysicalMaterial, SurfaceLambertMaterial, createSurfaceMaterialOptions
} from '../shaders/SurfaceMaterial.js';
import { Lut } from '../core/CustomLut.js'
import { NamedLut } from '../core/NamedLut.js'
import { buildBoundsTreeAsync } from '../Math/meshBVH.js';
import { formatDataValue } from '../utility/formatDataValue.js';

// Cache key for the un-morphed surface.
const BASE_MORPH_KEY = "__base__";

// How many bounds trees to keep per surface. The base tree is never evicted, so
// this bounds the extra cost at (limit - 1) morph states. At std.141 pial
// density each tree is ~3MB, so 3 caps a hemisphere at ~9MB -- roughly half what
// the morph position/normal arrays already cost.
// pial, white, smoothwm, inflated, sphere.reg
const BOUNDS_TREE_CACHE_LIMIT = 6;

const MATERIAL_PARAMS_COMMON = {
  'transparent' : true,
  'side': DoubleSide,
  'wireframeLinewidth' : 0.1,
  'vertexColors' : true,
  'forceSinglePass' : false,
  'flatShading' : false
};

const MATERIAL_PARAMS_BASIC = {
  ...MATERIAL_PARAMS_COMMON,
  'reflectivity' : 0
};

// no `reflectivity`: the physical node material does not have it, and `ior`
// sets the same thing
const MATERIAL_PARAMS_MORE = {
  ...MATERIAL_PARAMS_COMMON,
  'roughness' : 0.3,
  'ior' : 1.6,
  'clearcoat' : 0,
  'clearcoatRoughness' : 1,
  'specularIntensity' : 1
}

const PLANE_NORMAL_BASIS = {
  'axial'     : new Vector3().set(0, 0, 1),
  'sagittal'  : new Vector3().set(1, 0, 0),
  'coronal'   : new Vector3().set(0, 1, 0),
}
// freemesh
// CONSTANTS.DEFAULT_COLOR = 0;
// CONSTANTS.VERTEX_COLOR = 1;
// CONSTANTS.VOXEL_COLOR = 2;
// CONSTANTS.ELECTRODE_COLOR = 3;



function continuousValueToColor(values, buffer, {
  // for NamedLut or normal Lut
  colorLut,
  // for normal Lut if colorLut is missing
  minValue, maxValue, cmapName = "rainbow",
  cutoffVMin = NaN, cutoffVMax = NaN, dynamicColorRange = false,
  nSkipValues = 0, backupArray = null
} = {}) {

  const nVals = values.length - nSkipValues;

  // Color is always RGB, no alpha is used
  const nBufs = buffer.length / 3;

  const n = nVals > nBufs ? nBufs : nVals;

  // No color to calculate
  if( n <= 0 ) { return; }

  if( minValue === undefined ) { minValue = -1; }
  if( maxValue === undefined ) { maxValue = 1; }

  if( isNaN( cutoffVMin ) ) {
    cutoffVMin = minValue ?? -1;
  }
  if( isNaN( cutoffVMax ) ) {
    cutoffVMax = maxValue ?? 1;
  }

  const _tmpColor = new Color();

  /*
  if( colorLut instanceof NamedLut ) {
    //
  } else if ( colorLut instanceof Lut ) {
    //
  } else {

    colorLut = new Lut( cmapName , 256 );
  }*/
  // display (sRGB) bytes, like the annotation colors that share this attribute:
  // `SurfaceMaterial` blends it in display space and converts once at the end
  colorLut = new Lut( cmapName , 256, false );
  colorLut.minV = dynamicColorRange ? cutoffVMin : minValue;
  colorLut.maxV = dynamicColorRange ? cutoffVMax : maxValue;

  let vi = nSkipValues;
  const hasBackupArray = backupArray !== null;
  for(let i = 0; i < n; i++, vi++) {
    const value = values[ vi ];
    const i3 = i * 3
    if( value == 0.0 || value < cutoffVMin || value > cutoffVMax ) {
      if( hasBackupArray ) {
        buffer[ i3 ] = backupArray[ i3 ];
        buffer[ i3 + 1 ] = backupArray[ i3 + 1 ];
        buffer[ i3 + 2 ] = backupArray[ i3 + 2 ];
      } else {
        buffer[ i3 ] = 255;
        buffer[ i3 + 1 ] = 255;
        buffer[ i3 + 2 ] = 255;
      }
    } else {
      const tmpColor = colorLut.getColor( values[ vi ], _tmpColor );
      buffer[ i3 ] = tmpColor.r * 255;
      buffer[ i3 + 1 ] = tmpColor.g * 255;
      buffer[ i3 + 2 ] = tmpColor.b * 255;
    }
  }

}

class FreeMesh extends AbstractThreeBrainObject {

  setColors( dataArray, {
    isContinuous = true, overlay = true,
    // for continuous
    //    alternatively
    continuousColorMapName = null, minValue = NaN, maxValue = NaN,
    cutoffVMin = NaN, cutoffVMax = NaN, dynamicColorRange = false,
    // for discontinuous
    discreteColorSize = 4, discreteColorMax = 255,
    dataName = ""
  } = {}) {

    const stateKey = overlay ? "overlay" : "underlay";
    const bufferArray = overlay ? this.overlayArray : this.underlayArray;
    const underlayArray = this.underlayArray;
    const stateDict = overlay ? this.state.overlay : this.state.underlay;
    const colorAttribute = overlay ? this._geometry.attributes.overlayColor : this._geometry.attributes.color;

    // colors not set by `pre_render` are overridden by the surface color
    // controllers on the next render
    if( overlay ) { stateDict.signature = null; }

    if( !dataArray ) {
      if( dataName !== "[none]" && stateDict.dataName === dataName ) {
        dataArray = stateDict.dataArray;
      } else {
        // reset vertex
        if( overlay ) {
          this.overlayArray.set( this.underlayArray );
          colorAttribute.needsUpdate = true;
        }
        stateDict.dataName = "[none]";
        return;
      }
    }
    if( !dataArray || !dataArray.length ) {
      throw new Error("dataArray must be an array with positive length.");
    }


    if( isContinuous ) {

      let continuousColorMap;
      if( typeof dataName === "string" ) {
        if( this._canvas.colorMaps.has(dataName) ) {
          continuousColorMap = this._canvas.colorMaps.get( dataName );
        } else {
          const dataName2 = dataName.replaceAll(/[\/\\ ]+/g, '.');
          if( this._canvas.colorMaps.has(dataName2) ) {
            continuousColorMap = this._canvas.colorMaps.get( dataName2 );
          }
        }
      }

      // make sure minValue and maxValue are valid
      const minValueIsValid = typeof minValue !== "number" || isNaN(minValue),
            maxValueIsValid = typeof maxValue !== "number" || isNaN(maxValue);

      if( minValueIsValid || maxValueIsValid ) {
        let minValue2 = Infinity, maxValue2 = -Infinity;
        for(let ii = 0; ii < dataArray.length; ii++) {
          const v = dataArray[ ii ];
          if( minValue2 > v ) {
            minValue2 = v;
          }
          if( maxValue2 < v ) {
            maxValue2 = v;
          }
        }
        if( minValueIsValid ) {
          minValue = minValue2;
        }
        if( maxValueIsValid ) {
          maxValue = maxValue2;
        }
      }

      // an explicit color map wins over the electrode color map of the same name
      if( typeof continuousColorMapName !== "string" ) {
        continuousColorMapName = continuousColorMap ? dataName : this.state.defaultColorMap;
      }

      if ( isNaN(cutoffVMin) ) {
        cutoffVMin = typeof stateDict.cutoffVMin === "number" ? stateDict.cutoffVMin : minValue;
      }
      if ( isNaN(cutoffVMax) ) {
        cutoffVMax = typeof stateDict.cutoffVMax === "number" ? stateDict.cutoffVMax : maxValue;
      }

      continuousValueToColor(
        dataArray,
        bufferArray,
        {
          // colorLut : continuousColorMap,
          cmapName : continuousColorMapName,
          minValue : minValue,
          maxValue : maxValue,
          cutoffVMin: cutoffVMin,
          cutoffVMax: cutoffVMax,
          dynamicColorRange: dynamicColorRange,
          backupArray: underlayArray,
        }
      );
      stateDict.dataArray = dataArray;
      stateDict.dataItemSize = 1;
      stateDict.isContinuous = true;
      stateDict.colorMapName = continuousColorMapName;
      stateDict.vmin = minValue;
      stateDict.vmax = maxValue;
      stateDict.cutoffVMin = cutoffVMin;
      stateDict.cutoffVMax = cutoffVMax;
      stateDict.dataName = dataName;

    } else {
      // default is setting colors with RGBA, Uint8Array
      const colorScale = 255 / discreteColorMax;

      // Color is always RGB, no alpha is used
      const nBufferItems = bufferArray.length / 3;
      const valueItems = dataArray.length / discreteColorSize;

      const n = nBufferItems > valueItems ? valueItems : nBufferItems;

      if( discreteColorSize < 3 ) {
        for(let i = 0; i < n; i++) {
          const rrr = dataArray[ i * discreteColorSize ] * colorScale;
          bufferArray[ i * 3 ] = rrr;
          bufferArray[ i * 3 + 1 ] = rrr;
          bufferArray[ i * 3 + 2 ] = rrr;
        }
      } else {
        for(let i = 0; i < n; i++) {
          const bufferIndex = i * discreteColorSize;
          bufferArray[ i * 3 ] = dataArray[ bufferIndex ] * colorScale;
          bufferArray[ i * 3 + 1 ] = dataArray[ bufferIndex + 1 ] * colorScale;
          bufferArray[ i * 3 + 2 ] = dataArray[ bufferIndex + 2 ] * colorScale;
        }
      }

      stateDict.dataArray = dataArray;
      stateDict.dataItemSize = discreteColorSize;
      stateDict.isContinuous = false;
      stateDict.vmax = discreteColorMax;
      stateDict.vmin = 0;
    }

    stateDict.dataName = dataName;
    colorAttribute.needsUpdate = true;

  }


  setMappingType( type ) {
    let changed = false;
    for ( let materialType in this._materials ) {
      const material = this._materials[ materialType ];
      changed = material.setMappingType( type ) || changed;
    }
    return changed;
  }
  getMappingType() {
    return this._materials.MeshPhysicalMaterial.getMappingType();
  }

  setOverlayMaskEnabled( enabled ) {
    let changed = false;
    for ( let materialType in this._materials ) {
      const material = this._materials[ materialType ];
      changed = material.setOverlayMaskEnabled( enabled ) || changed;
    }
    return changed;
  }

  /**
   * Resolves a vertex-data name (annotation or measurement) into its metadata.
   * Returns `undefined` when the data is absent, still loading, or does not
   * match this surface. Used by the surface controllers to decide whether a
   * threshold is continuous or discrete.
   */
  getVertexDataInfo( dataName ) {
    if( typeof dataName !== "string" || dataName === "[none]" ) { return; }

    const dataObject = this._canvas.get_data(
      `${ this._hemispherePrefix }h_annotation_${ dataName }`,
      this.name, this.group_name );

    if( !dataObject || dataObject.isInvalid ) { return; }
    if( dataObject.nVertices !== this.__nvertices ) { return; }

    if( dataObject.isSurfaceMeasurement ) {
      return {
        isContinuous  : true,
        min           : dataObject.min,
        max           : dataObject.max,
        nVertices     : dataObject.nVertices,
      };
    }

    if( dataObject.isSurfaceAnnotation ) {
      // annotations without an embedded color table carry no label keys and
      // hence cannot be thresholded
      if( !dataObject.vertexKeys || !dataObject.labels ) { return; }
      return {
        isContinuous  : false,
        labels        : dataObject.labels,
        nVertices     : dataObject.nVertices,
      };
    }

    return;
  }

  _isVertexIndex( vertexIndex ) {
    return typeof vertexIndex === "number" &&
      vertexIndex >= 0 && vertexIndex < this.__nvertices;
  }

  /**
   * What a named vertex dataset carries at `vertexIndex`, as `"<v> (<name>)"`
   * for measurements or `"<label> (<name>)"` for annotations. The value leads
   * because the info panel is narrow: a long data name (a file name, say) may
   * run off the edge, but it cannot hide the value. Returns undefined when the
   * data is absent, still loading, or belongs to another surface.
   */
  formatVertexValue( dataName, vertexIndex ) {
    if( typeof dataName !== "string" || dataName === "" || dataName === "[none]" ) { return; }
    if( !this._isVertexIndex( vertexIndex ) ) { return; }

    const dataObject = this._canvas.get_data(
      `${ this._hemispherePrefix }h_annotation_${ dataName }`,
      this.name, this.group_name );

    if( !dataObject || dataObject.isInvalid ) { return; }
    if( dataObject.nVertices !== this.__nvertices ) { return; }

    if( dataObject.isSurfaceMeasurement ) {
      // `_frameData` is the frame currently on screen; `vertexData` holds them all
      const values = dataObject._frameData;
      if( !values || values.length <= vertexIndex ) { return; }
      return `${ formatDataValue( values[ vertexIndex ] ) } (${ dataName })`;
    }

    if( dataObject.isSurfaceAnnotation ) {
      const vertexKeys = dataObject.vertexKeys,
            labels = dataObject.labels;
      if( !vertexKeys || !labels ) { return; }
      const label = labels.get( vertexKeys[ vertexIndex ] );
      if( label === undefined ) { return; }
      return `${ label } (${ dataName })`;
    }

    return;
  }

  /**
   * The primary vertex value -- what the surface is shaded with underneath any
   * overlay, typically sulc. Stored under its own data key rather than as an
   * annotation, so it needs a separate read from `formatVertexValue`.
   */
  formatPrimaryVertexValue( vertexIndex ) {
    if( !this._isVertexIndex( vertexIndex ) ) { return; }

    const dataObject = this._canvas.get_data(
      `${ this._hemispherePrefix }h_primary_vertex_color`,
      this.name, this.group_name );

    if( !dataObject || !dataObject.isSurfaceMeasurement ) { return; }
    if( dataObject.nVertices !== this.__nvertices ) { return; }

    const values = dataObject._frameData;
    if( !values || values.length <= vertexIndex ) { return; }

    return `${ this._vertex_cname || "value" } = ${ formatDataValue( values[ vertexIndex ] ) }`;
  }

  /**
   * Focus-mode info lines. `hit` carries the intersection context; indices in it
   * are three.js (0-based) and are converted to 1-based here, at the reporting
   * boundary, so R and the panel agree.
   */
  getInfoText( type, hit ) {
    switch ( type ) {

      case "type":
        // deliberately not "cortical" / "subcortical": subcortical surfaces are
        // routinely loaded through this same path, so the distinction would
        // often be wrong
        return `Type:      Surface (${ this.surface_type || "unknown" }, ${ this.hemisphere })`;

      case "index": {
        if( !hit || !this._isVertexIndex( hit.vertexIndex ) ) { return; }
        let text = `Vertex:    ${ hit.vertexIndex + 1 }`;
        if( typeof hit.faceIndex === "number" && hit.faceIndex >= 0 ) {
          text += `   Face: ${ hit.faceIndex + 1 }`;
        }
        const underlay = this.formatPrimaryVertexValue( hit.vertexIndex );
        if( underlay ) { text += `   ${ underlay }`; }
        return text;
      }

      case "display": {
        if( !hit ) { return; }
        const text = this.formatVertexValue( this.state.overlay.dataName, hit.vertexIndex );
        if( !text ) { return; }
        return `Display:   ${ text }`;
      }

      case "threshold": {
        if( !hit ) { return; }
        const dataName = this._canvas.get_state( "surfaceThresholdData", "[none]" );
        const text = this.formatVertexValue( dataName, hit.vertexIndex );
        if( !text ) { return; }
        return `Threshold: ${ text }`;
      }

      case "name":
        return this.name;

      // an unanswered key contributes no line
      default:
        return;
    }
  }

  /**
   * Recomputes `overlayMaskArray` from the surface threshold controllers.
   * Called on every render, so it exits early unless the inputs changed.
   */
  updateOverlayMask() {

    const thresholdState = this.state.threshold;
    const dataName = this._canvas.get_state( "surfaceThresholdData", "[none]" );
    const thresholdValues = asArray( this._canvas.get_state( "surfaceThresholdValues" ) );
    const operator = this._canvas.get_state( "surfaceThresholdMethod" );

    const signature = `${ dataName }|${ thresholdValues.join(",") }|${ operator }`;
    if( thresholdState.signature === signature ) { return; }

    const maskArray = this.overlayMaskArray;
    const maskAttribute = this._geometry.attributes.overlayMask;

    // resets the mask so every vertex passes; `resolved` marks whether the
    // reason is final (vs. data that has not finished loading, in which case
    // the signature is not stored and the next render retries)
    const disableThreshold = ( resolved ) => {
      if( thresholdState.active ) {
        maskArray.fill( 1 );
        maskAttribute.needsUpdate = true;
      }
      thresholdState.active = false;
      thresholdState.dataName = "[none]";
      thresholdState.signature = resolved ? signature : null;
      this.setOverlayMaskEnabled( false );
    };

    if( dataName === "[none]" || thresholdValues.length === 0 ) {
      disableThreshold( true );
      return;
    }

    const dataObject = this._canvas.get_data(
      `${ this._hemispherePrefix }h_annotation_${ dataName }`,
      this.name, this.group_name );

    if( !dataObject || dataObject.isInvalid ) {
      // possibly still loading: retry on the next render
      disableThreshold( false );
      return;
    }

    if( dataObject.nVertices !== this.__nvertices ) {
      // e.g. the threshold data belongs to the other hemisphere
      disableThreshold( true );
      return;
    }

    let isPassed;

    if( dataObject.isSurfaceMeasurement ) {

      // '|v| < T1', '|v| >= T1', 'v < T1', 'v >= T1',
      // 'v in [T1, T2]', 'v not in [T1,T2]'
      if(
        !( operator >= 0 && operator < CONSTANTS.THRESHOLD_OPERATORS.length )
      ) {
        disableThreshold( true );
        return;
      }
      const opstr = CONSTANTS.THRESHOLD_OPERATORS[ operator ];
      let t1 = thresholdValues[ 0 ];
      if( typeof t1 !== "number" || isNaN( t1 ) ) {
        disableThreshold( true );
        return;
      }

      switch ( opstr ) {
        case 'v = T1':
          isPassed = ( v ) => { return v == t1; };
          break;

        case '|v| < T1':
          isPassed = ( v ) => { return Math.abs( v ) < t1; };
          break;

        case '|v| >= T1':
          isPassed = ( v ) => { return Math.abs( v ) >= t1; };
          break;

        case 'v < T1':
          isPassed = ( v ) => { return v < t1; };
          break;

        case 'v >= T1':
          isPassed = ( v ) => { return v >= t1; };
          break;

        default:
          // 'v in [T1, T2]' or 'v not in [T1,T2]'
          let t2 = Math.abs(t1);
          if( thresholdValues.length === 1 ){
            t1 = -t2;
          } else {
            t2 = thresholdValues[1];
            if( t1 > t2 ){
              t2 = t1;
              t1 = thresholdValues[1];
            }
          }
          if( opstr === 'v in [T1, T2]' ) {
            isPassed = ( v ) => { return (v <= t2 && v >= t1); };
          } else {
            // 'v not in [T1,T2]'
            isPassed = ( v ) => { return (v > t2 || v < t1); };
          }
      };

      // only the first frame is used, matching how the color path consumes
      // `vertexData`
      const values = dataObject.vertexData;
      for( let ii = 0; ii < this.__nvertices; ii++ ) {
        maskArray[ ii ] = isPassed( values[ ii ] ) ? 1 : 0;
      }

    } else if ( dataObject.isSurfaceAnnotation ) {

      const vertexKeys = dataObject.vertexKeys,
            labels = dataObject.labels;
      if( !vertexKeys || !labels ) {
        disableThreshold( true );
        return;
      }

      // resolve the selected label names into the set of passing keys once
      const selectedNames = new Set(
        thresholdValues.map( v => { return `${ v }`.trim(); } )
      );
      const passingKeys = new Set();
      labels.forEach(( labelName, key ) => {
        if( selectedNames.has( `${ labelName }`.trim() ) ) {
          passingKeys.add( key );
        }
      });

      for( let ii = 0; ii < this.__nvertices; ii++ ) {
        maskArray[ ii ] = passingKeys.has( vertexKeys[ ii ] ) ? 1 : 0;
      }

    } else {
      disableThreshold( true );
      return;
    }

    maskAttribute.needsUpdate = true;
    thresholdState.active = true;
    thresholdState.dataName = dataName;
    thresholdState.signature = signature;
    this.setOverlayMaskEnabled( true );

  }

  _set_color_from_datacube2( m, bias = 3.0 ){
    // console.debug("Generating surface colors from volume data...");

    if( !m || !m.isDataCube2 ){
      this.setMappingType( CONSTANTS.DEFAULT_COLOR );
      return;
    }

    if( this.getMappingType() === CONSTANTS.DEFAULT_COLOR ) {
      return;
    }

    if(
      typeof this.surface_type !== "string" ||
      ['pial', 'white', 'smoothwm'].indexOf( this.surface_type ) === -1
    ) {
      this.setMappingType( CONSTANTS.DEFAULT_COLOR );
      return;
    }

    this._volume_texture.image = m.colorTexture.image;
    this._volume_texture.format = m.colorTexture.format;

    // world to IJK
    // this._material_options.volumeMatrixInverse.value.copy(
    //   m._originalData.ijk2tkrRAS
    // ).invert();

    // world -> voxel index, with voxel centers at integer indices (the volume's
    // `model2vox`, as its ray-march and the slice overlay use); the shader adds
    // 0.5 to land in the texel of the voxel whose center is nearest
    this._material_options.volumeMatrixInverse.value
      .copy( m.model2vox ).invert()
      .premultiply( m.object.matrixWorld )
      .invert();

    this._material_options.scale_inv.value.set(
      1 / m.modelShape.x,
      1 / m.modelShape.y,
      1 / m.modelShape.z
    );

    /**
     * We want to enable USE_COLOR_ALPHA so that vColor is vec4,
     * This requires vertexAlphas to be true
     * https://github.com/mrdoob/three.js/blob/be137e6da5fd682555cdcf5c8002717e4528f879/src/renderers/WebGLRenderer.js#L1442
    */
    setShaderProperty( this._mesh.material, 'vertexColors', true );
    // this._material_options.sampler_bias.value = bias;
    // this._material_options.sampler_step.value = bias / 2;
    this._volume_texture.needsUpdate = true;

  }

  useMorphTarget( otherSurface, { duration = NaN, targetInfluence = NaN } = {} ) {

    let morphTargetIndex = -1;

    if( otherSurface ) {
      if( otherSurface.isThreeBrainObject ) {
        if( !otherSurface.isFreeMesh ) { return; }
        otherSurface = otherSurface.object;
      }

      // check if two surfaces have the same number of vertices
      const sourcePositionAttribute = this.object.geometry.getAttribute('position');
      if( !sourcePositionAttribute ) {
        throw new Error("`useMorphTarget`: there is no `position` attribute in source geometry.")
      }

      const targetPositionAttribute = otherSurface.geometry.getAttribute('position'),
            targetNormalAttribute = otherSurface.geometry.getAttribute('normal')
      if( !targetPositionAttribute ) {
        throw new Error("`useMorphTarget`: there is no `position` attribute in target geometry.")
      }

      const nVertices = sourcePositionAttribute.count;

      if( nVertices != targetPositionAttribute.count ) {
        throw new Error("`useMorphTarget`: the number of geometry vertices are not the same.")
      }

      const morphAttributes = this.object.geometry.morphAttributes;
      // Set morph target attributes
      if( !Array.isArray( this.object.morphTargetInfluences ) ) {
        this.object.morphTargetInfluences = [];
      }
      if( !Array.isArray( morphAttributes.position ) ) {
        morphAttributes.position = [];
        morphAttributes.normal = [];
      }

      morphTargetIndex = this.morphState.targets.indexOf( otherSurface.name );
      if( morphTargetIndex < 0 ) {
        // this is a new surface. Need to construct morph target
        morphTargetIndex = this.morphState.targets.length;

        const morphArraySrcPosition = targetPositionAttribute.array,
              morphArraySrcNormal = targetNormalAttribute.array;
        const morphArrayDstPosition = new Float32Array( nVertices * 3 ),
              morphArrayDstNormal = new Float32Array( nVertices * 3 )

        const transformSrcToMorphTarget = this._tmpMat4
          .copy( this.object.matrixWorld ).invert()
          .premultiply( otherSurface.matrixWorld );
        const translateSrcToMorphTarget = this._tmpVec3A
          .setFromMatrixPosition( transformSrcToMorphTarget );
        transformSrcToMorphTarget.setPosition( this._tmpVec3.set(0, 0, 0) );

        for( let i = 0; i < nVertices ; i++ ) {
          this._tmpVec3
            .fromArray( morphArraySrcPosition, i * 3 )
            .applyMatrix4( transformSrcToMorphTarget )
            .add( translateSrcToMorphTarget )
            .toArray( morphArrayDstPosition, i * 3 );

          this._tmpVec3
            .fromArray( morphArraySrcNormal, i * 3 )
            .applyMatrix4( transformSrcToMorphTarget )
            .toArray( morphArrayDstNormal, i * 3 );
        }

        this.morphState.targets.push( otherSurface.name );
        this.object.morphTargetInfluences[ morphTargetIndex ] = 0;
        morphAttributes.position[ morphTargetIndex ] = new BufferAttribute( morphArrayDstPosition, 3);
        morphAttributes.normal[ morphTargetIndex ] = new BufferAttribute( morphArrayDstNormal, 3);

        // A shader only reads morph targets when the geometry had them while it
        // was built, and three compares the render object's cache key (which
        // lists the morph attributes) only after the material's version
        // changes. Without this, a new morph target animates its influences and
        // nothing moves. `WebGLRenderer` rebuilt by itself, because its program
        // cache key counted the morph targets.
        for( const materialType in this._materials ) {
          this._materials[ materialType ].needsUpdate = true;
        }
      }

      targetInfluence = isNaN(targetInfluence) ? 1 : targetInfluence;

      this.morphState.exists = true;
    } else {
      targetInfluence = 0;
      morphTargetIndex = -1;
    }

    for( let ii = 0; ii < this.morphState.targets.length; ii++ ) {
      this.morphState.endInfluence[ ii ] = ii == morphTargetIndex ? targetInfluence : 0;
      this.morphState.startInfluence[ ii ] = this.object.morphTargetInfluences[ ii ];
    }

    if( !isNaN(duration) ) {
      this.morphState.duration = duration;
    }

    this.morphState.timeStarted = this._canvas.globalClock.setTimeout( this.morphState.duration );
    this.morphState.enabled = true;
    this._canvas.needsUpdate = true;

  }

  useMaterial( material_type, update_canvas = false ){

    if( material_type in this._materials ){
      const vertexColors = this.object.material.vertexColors;
      const opacity = this.object.material.opacity;
      const _m = this._materials[ material_type ];
      let _o;

      /*
      if( this.hemisphere.toLocaleLowerCase().startsWith("r") ) {
        _o = this._canvas.get_state("surface_opacity_right") || 0;
      } else {
        _o = this._canvas.get_state("surface_opacity_left") || 0;
      }
      */

      this._material_type = material_type;
      this.object.material = _m;
      this.object.material.vertexColors = vertexColors;
      this._mesh.material.opacity = opacity;
      this.object.material.needsUpdate = true;
      if( update_canvas ){
        this._canvas.needsUpdate = true;
      }
    }
  }

  cloneForExporter({
    target = CONSTANTS.RENDER_CANVAS.main,
    materialModifier = {}
  } = {}) {

    if( !this.object || !this.object.isMesh ) { return null; }
    if( !this.object.visible ) { return null; }

    const geometry = this.object.geometry.clone();

    // Use RGBA for color
    const blendFactor = this._canvas.get_state("surface_color_blend", 1) * 0.5;
    const underlayArray = this.underlayArray;
    const overlayArray = this.overlayArray;
    const maskArray = this.overlayMaskArray;
    const maskActive = this.state.threshold.active;
    const blendArray = new Uint8Array( this.__nvertices * 4 ).fill(255);

    for( let ii = 0 ; ii < this.__nvertices; ii++ ) {
      const ii3 = ii * 3;
      // masked-out vertices display the underlay color (see SurfaceMaterial.js)
      const overlaySource = ( maskActive && maskArray[ ii ] < 0.5 ) ? underlayArray : overlayArray;

      // gl_FragColor.rgb = gl_FragColor.rgb * 0.5 + mix( vUnderlayColor.rgb, vColor2.rgb, blend_factor ) * 0.5;
      blendArray[ ii * 4 ] = underlayArray[ ii3 ] * (1 - blendFactor) + overlaySource[ ii3 ] * blendFactor;
      blendArray[ ii * 4 + 1 ] = underlayArray[ ii3 + 1 ] * (1 - blendFactor) + overlaySource[ ii3 + 1 ] * blendFactor;
      blendArray[ ii * 4 + 2 ] = underlayArray[ ii3 + 2 ] * (1 - blendFactor) + overlaySource[ ii3 + 2 ] * blendFactor;
    }
    geometry.deleteAttribute("overlayColor");
    geometry.deleteAttribute("overlayMask");
    geometry.deleteAttribute("color");
    geometry.setAttribute( 'color', new BufferAttribute( blendArray, 4, true ) );

    const currentMaterial = Object.assign(this.object.material.clone(), materialModifier);
    // the mask has been baked into `blendArray`; the cloned geometry no longer
    // carries the attribute. `Material.clone()` copies `defines` by value, so
    // this does not affect the live material.
    if( currentMaterial.defines ) {
      delete currentMaterial.defines.USE_SURFACE_OVERLAY_MASK;
    }

    const mesh = new Mesh(geometry, currentMaterial);

    mesh.layers.mask = this.object.layers.mask;
    mesh.applyMatrix4( this.object.matrixWorld );

    // delete morph attributes
    /**
    if(Array.isArray(this.object.morphTargetInfluences)) {
      mesh.morphTargetInfluences = [...this.object.morphTargetInfluences];
    } else {
      mesh.morphTargetInfluences = undefined;
      geometry.morphAttributes = {};
    }
     */
    mesh.morphTargetInfluences = undefined;
    geometry.morphAttributes = {};

    return mesh;

  }

  _link_electrodes(){

    if( !Array.isArray( this._linked_electrodes ) ){
      this._linked_electrodes = [];
      this._canvas.electrodes.forEach((v) => {
        for( let k in v ){
          this._linked_electrodes.push( v[ k ] );
        }
      });

      // this._linked_electrodes to shaders
      const elec_size = this._linked_electrodes.length;
      if( elec_size == 0 ){ return; }
      const elec_locs = new Uint8Array( elec_size * 4 );
      const locs_texture = new DataTexture( elec_locs, elec_size, 1 );

      locs_texture.minFilter = NearestFilter;
      locs_texture.magFilter = NearestFilter;
      locs_texture.format = RGBAFormat;
      locs_texture.type = UnsignedByteType;
      locs_texture.unpackAlignment = 1;
      locs_texture.needsUpdate = true;
      this._material_options.elec_locs.value = locs_texture;

      const elec_cols = new Uint8Array( elec_size * 4 );
      const cols_texture = new DataTexture( elec_cols, elec_size, 1 );

      cols_texture.minFilter = NearestFilter;
      cols_texture.magFilter = NearestFilter;
      cols_texture.format = RGBAFormat;
      cols_texture.type = UnsignedByteType;
      cols_texture.unpackAlignment = 1;
      cols_texture.needsUpdate = true;
      this._material_options.elec_cols.value = cols_texture;

      this._material_options.elec_size.value = elec_size;
      this._material_options.elec_active_size.value = elec_size;
      // the textures are part of the shader's cache key (see
      // `SurfaceMaterial.customProgramCacheKey()`)
      this._mesh.material.needsUpdate = true;
    }

    const e_size = this._linked_electrodes.length;
    if( !e_size ){ return; }

    const e_locs = this._material_options.elec_locs.value.image.data;
    const e_cols = this._material_options.elec_cols.value.image.data;

    const p = new Vector3();
    let ii = 0;
    this._linked_electrodes.forEach((el) => {
      if( el.material.isMeshBasicMaterial ){
        el.getWorldPosition( p );
        p.addScalar( 128 );
        e_locs[ ii * 4 ] = Math.round( p.x );
        e_locs[ ii * 4 + 1 ] = Math.round( p.y );
        e_locs[ ii * 4 + 2 ] = Math.round( p.z );
        e_cols[ ii * 4 ] = Math.floor( el.material.color.r * 255 );
        e_cols[ ii * 4 + 1 ] = Math.floor( el.material.color.g * 255 );
        e_cols[ ii * 4 + 2 ] = Math.floor( el.material.color.b * 255 );
        ii++;
      }
    });
    this._material_options.elec_locs.value.needsUpdate = true;
    this._material_options.elec_cols.value.needsUpdate = true;
    this._material_options.elec_active_size.value = ii;

  }

  updateFocusMode({ mode, objectType } = {}) {
    if( objectType === "all" || objectType === "surface mesh" ) {
      // make sure the bounds tree matches the morph state about to be picked
      this.prepareForRaycast();
      super.updateFocusMode({ mode : mode, objectType : objectType });
    } else {
      this.object.layers.disable( CONSTANTS.LAYER_SYS_RAYCASTER_ALL_15 );
    }
  }

  /**
   * Cache key naming the geometry currently on screen.
   *
   * Morphing animates `morphTargetInfluences`, but it always settles on an
   * endpoint: `pre_render` snaps every influence to its target once the
   * animation finishes, and `PresetSurface` only ever drives a single target to
   * full. Every resting state is therefore a static point set that can own its
   * own bounds tree.
   *
   * @returns {string|null} The cache key, or `null` partway through a morph,
   *   where the displayed geometry is a blend no prebuilt tree describes.
   */
  activeMorphKey() {
    const influences = this.object.morphTargetInfluences;
    if( !Array.isArray( influences ) || influences.length === 0 ) {
      return BASE_MORPH_KEY;
    }
    const morphPositions = this._geometry.morphAttributes.position;
    if( !Array.isArray( morphPositions ) ) { return BASE_MORPH_KEY; }

    let activeIndex = -1;
    for( let ii = 0; ii < influences.length; ii++ ) {
      const influence = influences[ ii ];
      if( influence <= 1e-4 ) { continue; }
      // partway through a morph, or two targets blended at once
      if( influence < 1 - 1e-4 || activeIndex >= 0 ) { return null; }
      activeIndex = ii;
    }
    if( activeIndex < 0 ) { return BASE_MORPH_KEY; }
    if( !morphPositions[ activeIndex ] ) { return null; }
    return this.morphState.targets[ activeIndex ] ?? `__morph_${ activeIndex }__`;
  }

  /**
   * Vertex positions backing a given cache key. Morph target positions are
   * already baked into this mesh's local space by `useMorphTarget`, so they can
   * be indexed by the shared index buffer exactly like the base positions.
   */
  _boundsTreePositions( key ) {
    if( key === BASE_MORPH_KEY ) {
      const attribute = this._geometry.getAttribute( 'position' );
      return attribute ? attribute.array : null;
    }
    const activeIndex = this.morphState.targets.indexOf( key );
    if( activeIndex < 0 ) { return null; }
    const attribute = this._geometry.morphAttributes.position[ activeIndex ];
    return attribute ? attribute.array : null;
  }

  _touchBoundsTreeKey( key ) {
    const idx = this._boundsTreeKeyOrder.indexOf( key );
    if( idx >= 0 ) { this._boundsTreeKeyOrder.splice( idx, 1 ); }
    this._boundsTreeKeyOrder.push( key );
  }

  // The base tree is never evicted: it is the state the viewer returns to.
  _evictBoundsTrees() {
    while( this._boundsTreeCache.size > BOUNDS_TREE_CACHE_LIMIT ) {
      const victim = this._boundsTreeKeyOrder.find( ( k ) => { return k !== BASE_MORPH_KEY; });
      if( victim === undefined ) { break; }
      this._boundsTreeKeyOrder.splice( this._boundsTreeKeyOrder.indexOf( victim ), 1 );
      this._boundsTreeCache.delete( victim );
    }
  }

  // Fire and forget: callers do not await this, so it must never reject.
  async _buildBoundsTree( key ) {
    try {
      if( this._boundsTreeDisposed ) { return; }
      if( this._boundsTreePending.has( key ) ) { return; }
      if( this._boundsTreeCache.has( key ) ) { return; }

      const positionArray = this._boundsTreePositions( key );
      if( !positionArray || !this._geometry || !this._geometry.index ) { return; }

      this._boundsTreePending.add( key );
      try {
        const boundsTree = await buildBoundsTreeAsync({
          positionArray : positionArray,
          indexArray    : this._geometry.index.array,
          app           : this._canvas._app,
        });
        if( this._boundsTreeDisposed ) { return; }
        this._boundsTreeCache.set( key, boundsTree );
        this._touchBoundsTreeKey( key );
        this._evictBoundsTrees();
      } finally {
        this._boundsTreePending.delete( key );
      }
    } catch (e) {
      // Picking still works without a tree, so a failure here is not fatal.
      console.warn( `FreeMesh: could not build a bounds tree for [${ this.name }] (${ key }).`, e );
    }
  }

  /**
   * Point `geometry.boundsTree` at the tree matching what is on screen, building
   * one in the background if there is none yet.
   *
   * Called by `ViewerCanvas.raycastObjects` immediately before intersecting.
   * When no tree is available the property is cleared and `acceleratedRaycast`
   * falls through to the stock three.js implementation -- slower, never wrong.
   */
  prepareForRaycast() {
    const geometry = this._geometry;
    if( !geometry || !geometry.index ) { return; }

    const key = this.activeMorphKey();
    if( key === null ) {
      // mid-morph: never pick against a pose that is not being displayed
      geometry.boundsTree = null;
      return;
    }

    const boundsTree = this._boundsTreeCache.get( key );
    if( boundsTree ) {
      geometry.boundsTree = boundsTree;
      this._touchBoundsTreeKey( key );
      return;
    }

    geometry.boundsTree = null;
    this._buildBoundsTree( key );
  }

  disposeBoundsTrees() {
    this._boundsTreeDisposed = true;
    this._boundsTreeCache.clear();
    this._boundsTreeKeyOrder.length = 0;
    if( this._geometry ) {
      this._geometry.boundsTree = null;
    }
  }

  finish_init(){

    super.finish_init();

    // Need to registr surface
    // instead of using surface name, use
    this.registerToMap( ['surfaces'] );

    // Warm the un-morphed tree now so the first pick is already fast. Runs in a
    // worker, so this does not delay initialization.
    this._buildBoundsTree( BASE_MORPH_KEY );

    this._material_options.shift.value.copy( this._mesh.parent.position );

    // this.setUnderlay(this._vertex_cname, true);
    // this._set_track( 0 );


    /*this._canvas.bind( this.name + "_link_electrodes", "canvas.finish_init", () => {
      let nm, el;
      this._canvas.electrodes.forEach((v) => {
        for(nm in v){
          el = v[ nm ];
        }
      });
    }, this._canvas.el );*/


    this.__initialized = true;
  }

  dispose(){
    super.dispose();
    this.disposeBoundsTrees();
    // `registerToMap( ['surfaces'] )` owns the `canvas.surfaces` entry and removes it on
    // the dispose event, which `_dispose` fires before this hook -- on every path,
    // including a direct `inst._dispose()`. Do not delete it here.
    try {
      this.object.removeFromParent();
    } catch (e) {}

    try {
      this.object.material.dispose();
      this.object.geometry.dispose();
    } catch (e) {}
  }

  pre_render({ mainCameraPositionNormalized, target = CONSTANTS.RENDER_CANVAS.main } = {}){
    // check material
    super.pre_render({ target : target });

    if( target !== CONSTANTS.RENDER_CANVAS.main ) { return; }

    const surfaceMorphGlobalFlag = this._canvas.get_state("surfaceUseMorph", false);

    // morph geometry
    const morphState = this.morphState;
    if( morphState.exists && morphState.enabled ) {

      const morphTargetInfluences = this.object.morphTargetInfluences;
      const morphTargets = morphState.targets;
      const morphTargetsLength = morphTargets.length;

      if( !surfaceMorphGlobalFlag ) {
        for( let ii = 0; ii < morphTargetsLength; ii++ ) {
          morphTargetInfluences[ ii ] = 0;
        }
        morphState.enabled = false;
      } else {
        const morphElapsed = this._canvas.globalClock.getElapsedTime() - this.morphState.timeStarted;
        const morphDuration = morphState.duration;
        const morphStartInfluence = morphState.startInfluence;
        const morphEndInfluence = morphState.endInfluence;

        if( morphElapsed >= morphDuration ) {
          for( let ii = 0; ii < morphTargetsLength; ii++ ) {
            morphTargetInfluences[ ii ] = morphEndInfluence[ ii ];
          }
          morphState.enabled = false;
        } else {
          const easeInOutFactor = (
            0.5 - 1 / (1 + Math.exp( ((morphElapsed / morphDuration) - 0.5) * 12 ) )
          ) * 1.0 + 0.5;
          for( let ii = 0; ii < morphTargetsLength; ii++ ) {
            morphTargetInfluences[ ii ] =
              easeInOutFactor * morphEndInfluence[ ii ] +
              (1 - easeInOutFactor) * morphStartInfluence[ ii ];
          }
        }
      }
    }

    // If not showing this subject, hide
    const sub = this._canvas.get_state("target_subject", "none");
    if( sub !== this.subject_code ) {
      this.object.visible = false;
      return;
    }

    if( this.forceVisible ) {
      this.object.visible = true;
    } else if( this.forceVisible === false ){
      this.object.visible = false;
      return;
    } else {
      this.object.visible = false;

      const surfaceType = this._canvas.get_state("surface_type", "none");
      if( this.isSubcortical ) {
        const subcorticalDisplay = this._canvas.get_state("subcortical_display");
        if( subcorticalDisplay === "both" || subcorticalDisplay === this.hemisphere ) {
          this.object.visible = true;
          this.object.material.opacity = this._canvas.get_state(`subcortical_opacity_${ this.hemisphere }`, 1.0);
        }
      } else {
        if(
          // use pial to morph
          ( surfaceMorphGlobalFlag && this.surface_type === "pial" ) ||
          // use original surface
          ( !surfaceMorphGlobalFlag && this.surface_type === surfaceType )
        ) {
          const materialType = this._canvas.get_state(`material_type_${ this.hemisphere }`, null);
          if( materialType !== "hidden" ) {
            this.object.visible = true;
            this.set_display_mode( materialType );
            // this.set_visibility( materialType !== 'hidden' );
            this.object.material.wireframe = materialType === 'wireframe';
            this.object.material.opacity = this._canvas.get_state(`surface_opacity_${ this.hemisphere }`, 1.0);

            let threshold = 1.0;
            if( this.hemisphere === "left" ) {
              threshold = this._canvas.get_state( "surface_mesh_clipping_left", 1.0 );
            } else if ( this.hemisphere === "right" ) {
              threshold = this._canvas.get_state( "surface_mesh_clipping_right", 1.0 );
            }
            this._material_options.mask_threshold.value = threshold;
          }
        }
      }

      if( !this.object.visible ) { return; }
    }

    // check material
    const _mty = this._canvas.get_state('surface_material_type') || this._material_type;
    if( !this.object.material['is' + _mty] ){
      this.useMaterial( _mty, false );
    }

    // compute render order
    if( !this.isROI && this.object.material.transparent && this.object.material.opacity < 0.5 ) {
      this.object.material.depthWrite = false;
      this.object.renderOrder = -1000;
      // this.object.material.side = FrontSide;
    } else {
      this.object.renderOrder = this._geometry.boundingSphere.center.dot( mainCameraPositionNormalized ) + this._geometry.boundingSphere.radius / 2.0;
      this.object.material.depthWrite = true;
      // this.object.material.side = DoubleSide;
    }



    // need to get current active datacube2
    const atlas_type = this._canvas.get_state("atlas_type", "none"),
          inst = this._canvas.threebrain_instances.get(`Atlas - ${atlas_type} (${sub})`),
          ctype = this._canvas.get_state("surface_color_type", "vertices"),
          sigma = this._canvas.get_state("surface_color_sigma", 3.0),
          blend = this._canvas.get_state("surface_color_blend", 0.4),
          decay = this._canvas.get_state("surface_color_decay", 0.15),
          radius = this._canvas.get_state("surface_color_radius", 10.0),
          refresh_flag = this._canvas.get_state("surface_color_refresh", undefined);

    let col_code, material_needs_update = false;

    setShaderProperty( this._mesh.material, 'transparent', this._mesh.material.opacity < 0.99 );
    switch (ctype) {
      case 'vertices':
        col_code = CONSTANTS.VERTEX_COLOR;
        const annotName = this._canvas.get_state("surfaceAnnotation", "[none]"),
              cmapName = this._canvas.get_state("surfaceColorMap", this.state.defaultColorMap),
              colorRange = asArray( this._canvas.get_state("surfaceColorRange") ),
              colorSignature = `${ annotName }|${ cmapName }|${ colorRange.join(",") }`;
        if( this.state.overlay.dataName !== annotName || this.state.overlay.signature !== colorSignature ) {
          // get data array
          let nodeDataObject = this._canvas.get_data(`${ this._hemispherePrefix }h_annotation_${annotName}`,
                this.name, this.group_name);
          if(
            !nodeDataObject || nodeDataObject.isInvalid ||
            !( nodeDataObject.isSurfaceAnnotation || nodeDataObject.isSurfaceMeasurement )
          ) {
            this.setColors( undefined, {
              overlay : true,
              dataName : "[none]",
            });
          } else {
            if( nodeDataObject.isSurfaceAnnotation ) {
              const itemSize = nodeDataObject.vertexColor.length / nodeDataObject.nVertices;
              this.setColors( nodeDataObject.vertexColor, {
                isContinuous : false, overlay : true,
                discreteColorSize : itemSize,
                dataName : annotName,
              });
            } else {
              // color range from the controllers, or else this surface's own
              // symmetric range (data not loaded when the controllers reset)
              let lb, ub;
              if( colorRange.length === 2 && colorRange.every( Number.isFinite ) ) {
                lb = Math.min( colorRange[0], colorRange[1] );
                ub = Math.max( colorRange[0], colorRange[1] );
              } else {
                ub = Math.max( Math.abs(nodeDataObject.max), Math.abs(nodeDataObject.min) );
                lb = -ub;
              }
              // the look-up table divides by the range width
              if( ub - lb <= 1e-12 ) { ub = lb + 1e-6; }
              // infinite cutoffs clamp out-of-range values to the end colors
              this.setColors( nodeDataObject.vertexData, {
                isContinuous : true, overlay : true,
                continuousColorMapName : cmapName,
                minValue : lb, maxValue : ub,
                cutoffVMin : -Infinity, cutoffVMax : Infinity,
                dataName : annotName,
              });
            }
          }
          // data still loading is retried through the `dataName` mismatch
          this.state.overlay.signature = colorSignature;
        }

        break;

      case 'sync from voxels':
        col_code = CONSTANTS.VOXEL_COLOR;
        setShaderProperty( this._mesh.material, 'transparent', true );

        // get current frame
        if( this.time_stamp.length ){
          let skip_frame = 0;

          const currentTime = this._canvas.animParameters.time;

          this.time_stamp.forEach((v, ii) => {
            if( v <= currentTime ){
              skip_frame = ii - 1;
            }
          });
          if( skip_frame < 0 ){ skip_frame = 0; }

          if( this.__skip_frame !== skip_frame){
            // this._set_track( skip_frame );
          }
        }
        break;

      case 'sync from electrodes':
        col_code = CONSTANTS.ELECTRODE_COLOR;
        this._link_electrodes();
        break;

      default:
        col_code = CONSTANTS.DEFAULT_COLOR;
    };

    // the threshold mask gates whichever overlay is active, so it is computed
    // outside the color-type switch
    this.updateOverlayMask();

    material_needs_update = this.setMappingType( col_code );
    if( this._material_options.blend_factor.value !== blend ){
      this._material_options.blend_factor.value = blend;
      material_needs_update = true;
    }
    if( this._material_options.elec_decay.value !== decay ){
      this._material_options.elec_decay.value = decay;
      material_needs_update = true;
    }
    if( this._material_options.elec_radius.value !== radius ){
      this._material_options.elec_radius.value = radius;
      material_needs_update = true;
    }
    if( this._blend_sigma !== sigma ){
      this._blend_sigma = sigma;
      material_needs_update = true;
    }
    if( this._refresh_flag !== refresh_flag ){
      this._refresh_flag = refresh_flag;
      material_needs_update = true;
    }

    // This step is slow
    if( material_needs_update && col_code === CONSTANTS.VOXEL_COLOR ){
      // need to get current active datacube2
      this._set_color_from_datacube2(inst, this._blend_sigma);
    }

    // set bias
    const brightness = this._canvas.get_state("sliceBrightness", 0.0);
    this._material_options.brightness.value = brightness;

    const contrast = this._canvas.get_state("sliceContrast", 0.0);
    this._material_options.contrast.value = contrast;

    const clippingPlaneName = this._canvas.get_state( "surfaceClippingPlane", "disabled" );
    if(
      this.surface_type === "pial" ||
      this.surface_type === "white" ||
      this.surface_type === "smoothwm"
    ) {
      const datacube = this._canvas.get_state("activeSliceInstance");
      const normal = PLANE_NORMAL_BASIS[ clippingPlaneName ];
      if( datacube && normal ) {
        const slicerState = this._canvas.get_state("sideCameraTrackMainCamera", "canonical");
        switch (slicerState) {
          case 'snap-to-electrode':
            this._tmpVec3.copy( normal )
              .applyQuaternion( this._canvas.crosshairGroup.quaternion );
            break;

          case 'line-of-sight':
            this._tmpVec3.copy( this._canvas.mainCamera.position );
            break;

          default:
            this._tmpVec3.copy( normal );
        }
        this.object.material.setClippingPlaneFromDataCube( datacube, this._tmpVec3 );
      } else {
        this.object.material.setClippingPlaneFromDataCube( null );
      }
    }

  }

  constructor(g, canvas){

    super( g, canvas );
    // this._params is g
    // this.name = this._params.name;
    // this.group_name = this._params.group.group_name;

    this.type = 'FreeMesh';
    this.isFreeMesh = true;

    this._tmpVec3 = new Vector3();
    this._tmpVec3A = new Vector3();
    this._tmpMat4 = new Matrix4();

    // Bounds trees for picking, keyed by morph state (see `prepareForRaycast`).
    // `_boundsTreeCache` holds only resolved trees; keys still being built are
    // tracked separately so a second pick does not queue a duplicate build.
    this._boundsTreeCache = new Map();
    this._boundsTreeKeyOrder = [];
    this._boundsTreePending = new Set();
    this._boundsTreeDisposed = false;

    // STEP 1: initial settings
    // when subject brain is messing, subject_code will be template subject such as N27,
    // and display_code will be the missing subject
    // actuall subject
    this.subject_code = this._params.subject_code;
    // display subject
    this.display_code = g.display_code ?? (
      canvas.get_data('subject_code', this._params.name, this.group_name) || this.subject_code
    );
    this.hemisphere = this._params.hemisphere || 'left';
    this.surface_type = this._params.surface_type;
    this.misc_name = '_misc_' + this.subject_code;
    this.misc_group_name = '_internal_group_data_' + this.subject_code;
    this._vertex_cname = this._canvas.get_data(
      `default_vertex_${ this.hemisphere[0] }h_${ this.surface_type }`, this.name, this.group_name) || "sulc";

    // STEP 2: data settings
    this._geometry = new BufferGeometry();

    this.morphState = {
      "exists"          : false,
      "enabled"         : false,
      "duration"        : 3,

      // globalClock.getElapsedTime() - timeStarted
      "timeStarted"     : 0,
      "startInfluence"  : [],
      "endInfluence"    : [],
      "targets"         : [],
    };

    const loaderData = g.meshObject ?? this._canvas.get_data('free_vertices_'+this.name, this.name, this.group_name);
    if( loaderData.isSurfaceMesh ) {

      this.__nvertices = loaderData.nVertices;
      this._geometry.setAttribute( 'position', new BufferAttribute(loaderData.position, 3) );
      if( loaderData.index ) {
        this._geometry.setIndex( new BufferAttribute(loaderData.index, 1, false) );
      }
      if( loaderData.normal ) {
        this._geometry.setAttribute( 'normal', new BufferAttribute(loaderData.normal, 3) );
      }

    } else {
      const vertices = loaderData;
      const faces = this._canvas.get_data('free_faces_'+g.name, this.name, this.group_name);
      // Make sure face index starts from 0
      const _face_min = min2(faces, 0);
      if(_face_min !== 0) {
        sub2(faces, _face_min);
      }

      // construct geometry
      this.__nvertices = vertices.length;
      const vertex_positions = new Float32Array( this.__nvertices * 3 ),
            face_orders = new Uint32Array( faces.length * 3 );

      vertices.forEach((v, ii) => {
        vertex_positions[ ii * 3 ] = v[0];
        vertex_positions[ ii * 3 + 1 ] = v[1];
        vertex_positions[ ii * 3 + 2 ] = v[2];
      });
      faces.forEach((v, ii) => {
        face_orders[ ii * 3 ] = v[0];
        face_orders[ ii * 3 + 1 ] = v[1];
        face_orders[ ii * 3 + 2 ] = v[2];
      });

      this._geometry.setIndex( new BufferAttribute(face_orders, 1, false) );
      this._geometry.setAttribute( 'position', new BufferAttribute(vertex_positions, 3) );
    }

    // for curv or sulc
    // this.baseColorArray = new Uint8Array( this.__nvertices * 4 ).fill(255);
    // this._geometry.setAttribute( 'color', new BufferAttribute( this.baseColorArray, 4, true ) );

    // underlay
    this.underlayArray = new Uint8Array( this.__nvertices * 3 ).fill(255);
    this._geometry.setAttribute( 'color', new BufferAttribute( this.underlayArray, 3, true ) );

    // overlay
    this.overlayArray = new Uint8Array( this.__nvertices * 3 ).fill(255);
    this._geometry.setAttribute( 'overlayColor', new BufferAttribute( this.overlayArray, 3, true ) );

    // overlay threshold mask: 1 = pass (show overlay), 0 = masked out (show underlay)
    // Float32Array because WebGPU has no single-component 8-bit vertex format
    this.overlayMaskArray = new Float32Array( this.__nvertices ).fill(1);
    this._geometry.setAttribute( 'overlayMask', new BufferAttribute( this.overlayMaskArray, 1 ) );

    this.state = {
      defaultColorMap : "BlueRed",
      threshold : {
        // change-detection key; null forces a recompute on the next render
        signature     : null,
        dataName      : "[none]",
        active        : false,
      },
      overlay : {
        // change-detection key of the surface color controllers; null forces
        // a recolor on the next render
        signature     : null,
        dataName      : "[none]",
        dataArray     : undefined,
        dataItemSize  : 1,
        isContinuous  : false,
        colorMapName  : "BlueRed",
        vmin          : -1,
        vmax          : 1,
      },
      underlay : {
        dataArray     : undefined,
        dataItemSize  : 1,
        isContinuous  : false,
        colorMapName  : "BlueRed",
        vmin          : -1,
        vmax          : 1,
      }
    };

    // gb.setAttribute( 'color', new Float32BufferAttribute( vertex_colors, 3 ) );
    // gb.setAttribute( 'normal', new Float32BufferAttribute( normals, 3 ) );

    // register sphere positions
    this.isROI = true;
    if( this.surface_type === "pial" ) {
      this.isROI = false;
      const hemAsTitle = this.hemisphere[0].toUpperCase() + this.hemisphere.substring(1);
      const sphereName = `FreeSurfer ${ hemAsTitle } Hemisphere - sphere (${this.subject_code})`;
      const sphereGroupName = `Surface - sphere (${this.subject_code})`;
      const sphereData = this._canvas.get_data(
        'free_vertices_' + sphereName,
        sphereName, sphereGroupName);
      if ( sphereData ) {
        if( sphereData.isSurfaceMesh ) {
          if( this.__nvertices === sphereData.nVertices ) {
            this._geometry.setAttribute( 'spherePosition', new BufferAttribute(sphereData.position, 3) );
          }
        } else {
          if( this.__nvertices === sphereData.length ) {

            const sphereVertices = new Float32Array( this.__nvertices * 3 );
            sphereData.forEach((v, ii) => {
              sphereVertices[ ii * 3 ] = v[0];
              sphereVertices[ ii * 3 + 1 ] = v[1];
              sphereVertices[ ii * 3 + 2 ] = v[2];
            });
            this._geometry.setAttribute( 'spherePosition', new BufferAttribute(sphereVertices, 3) );

          }
        }
      }
    } else if (this.surface_type === "white" || this.surface_type === "smoothwm") {
      this.isROI = false;
    }

    this._geometry.computeVertexNormals();
    this._geometry.computeBoundingBox();
    this._geometry.computeBoundingSphere();

    if( g.subcortical_info ) {
      this.isSubcortical = true;
      this.subcorticalInfo = g.subcortical_info;
      this._materialColor = new Color().set( this.subcorticalInfo.Color );
      this._materialColor.r = this._materialColor.r * 0.8 + 0.2;
      this._materialColor.g = this._materialColor.g * 0.8 + 0.2;
      this._materialColor.b = this._materialColor.b * 0.8 + 0.2;
    } else {
      this.isSubcortical = false;
      this._materialColor = new Color().set( "#ffffff" );
    }


    // STEP 3: mesh settings
    // For volume colors
    this._volume_margin_size = 128;
    this._volume_array = new Uint8Array( 32 );
    // fake texture, will update later
    this._volume_texture = new Data3DTexture(
      this._volume_array, 2, 2, 2
    );
    this._volume_texture.minFilter = NearestFilter;
    this._volume_texture.magFilter = NearestFilter;
    this._volume_texture.format = RGBAFormat;
    this._volume_texture.type = UnsignedByteType;
    this._volume_texture.unpackAlignment = 1;


    // shader uniforms; each has a `.value`
    this._material_options = createSurfaceMaterialOptions({
      volumeTexture : this._volume_texture,
      volumeScaleInverse : new Vector3(
        1 / this._volume_margin_size, 1 / this._volume_margin_size,
        1 / this._volume_margin_size
      ),
      clippingThrough : this._canvas.crosshairGroup.position,
    });

    this._materials = {
      'MeshPhysicalMaterial' : new SurfacePhysicalMaterial(
        MATERIAL_PARAMS_MORE, this._material_options ),
      'MeshLambertMaterial' : new SurfaceLambertMaterial(
        MATERIAL_PARAMS_BASIC, this._material_options )
    };
    this._materials.MeshPhysicalMaterial.color = this._materialColor;
    this._materials.MeshLambertMaterial.color = this._materialColor;

    //gb.faces = faces;

    this._geometry.name = 'geom_free_' + g.name;

    this._material_type = g.material_type || 'MeshPhysicalMaterial';
    this._mesh = new Mesh(this._geometry, this._materials[this._material_type]);
    this._mesh.name = 'mesh_free_' + g.name;

    this._mesh.position.fromArray(g.position);

    // calculate timestamps
    this.time_stamp = to_array( this._params.time_stamp );
    if(this.time_stamp.length > 0){

      let min, max;
      this.time_stamp.forEach((v) => {
        if( min === undefined || min > v ){ min = v; }
        if( max === undefined || max < v){ max = v; }
      });
      if( min !== undefined ){
        let min_t = this._canvas.get_state( 'time_range_min0' );
        if( min_t === undefined || min < min_t ){
          this._canvas.set_state( 'time_range_min0', min );
        }
      }
      if( max !== undefined ){
        let max_t = this._canvas.get_state( 'time_range_max0' );
        if( max_t === undefined || max < max_t ){
          this._canvas.set_state( 'time_range_max0', max );
        }
      }

    }

    // register userData to comply with main framework
    this._mesh.userData.construct_params = g;

    // animation data (for backward-compatibility)
    this._mesh.userData.ani_name = 'default';
    this._mesh.userData.ani_all_names = Object.keys( g.keyframes );
    this._mesh.userData.ani_exists = false;

    /**
     * Now set the vertex colors: sulc + underlay + overlay
     * sulc will be assigned to "color" attributes and "underlay" (if no other choices)
     * underlay will be
     *
     */
    // Set base colors to be sulc
    const prefix = this.hemisphere.toLocaleLowerCase()[0];
    let sulcValues = this._canvas.get_data(`${ prefix }h_primary_vertex_color`, this.name, this.group_name);
    this._hemispherePrefix = prefix;
    const nvertices = this.__nvertices;
    if( sulcValues && sulcValues.isSurfaceMeasurement && sulcValues.nVertices == nvertices ) {

      const sulcRange = [ sulcValues.min , sulcValues.max ];
      const sulcData = sulcValues._frameData;

      const scale = Math.max(sulcRange[1], -sulcRange[0]);

      // generate color for each vertices
      const _transform = (v) => {
        return 0.7 / ( Math.exp( v * 10.0 / scale ) + 1.0 ) + 0.3;
        // return 1. / ( Math.exp( v * 10.0 / scale ) + 1.0 );
      };

      const underlayArray = this.underlayArray,
            overlayArray = this.overlayArray;
      sulcData.forEach((v, ii) => {

        if( ii >= nvertices ){ return; }
        // Make it lighter using sigmoid function
        const col = Math.floor( _transform(v) * 255 );
        const ii3 = ii * 3,
              ii4 = ii * 4;
        underlayArray[ ii3 ] = col;
        underlayArray[ ii3 + 1 ] = col;
        underlayArray[ ii3 + 2 ] = col;

        overlayArray[ ii3 ] = col;
        overlayArray[ ii3 + 1 ] = col;
        overlayArray[ ii3 + 2 ] = col;

      });

    }

    // get potential overlay list
    let _annotationList = this._canvas.get_data("annotation_list", this.name, this.group_name);
    if( typeof _annotationList === "string" ) {
      _annotationList = [ _annotationList ];
    }
    if(Array.isArray(_annotationList) && _annotationList.length > 0) {
      this._annotationList = [..._annotationList];
    } else {
      this._annotationList = [];
    }


    // register object
    this.object = this._mesh;

    const subjectData = this._canvas.shared_data.get( this.subject_code );
    const summaryKey = `${ this.hemisphere[0].toLowerCase() }h.${ this.surface_type }`;

    subjectData.surfaceSummary[ summaryKey ] = {
      name  : this.name,
      type  : this.surface_type,
      isROI : this.isROI,
      isSubcortical : this.isSubcortical,
      hemisphere    : this.hemisphere,
      nvertices     : this.__nvertices,
    };
  }

}


function gen_free(g, canvas){
  if( g.isSurfaceMesh ) {
    const subjectCode = canvas.get_state("target_subject");
    const surfaceType = g.fileName ?? "Custom";
    let hemisphere = g.hemisphere;

    if( typeof hemisphere !== "string" || hemisphere.length === 0 || ["r", "l", "R", "L"].indexOf( hemisphere[0] ) === -1) {
      const positionArray = g.position;
      const nItems = positionArray.length / 3;
      let rAxis = 0;
      for(let i = 0; i < nItems; i++ ) {
        rAxis += positionArray[ i * 3 ] / nItems;
      }
      if( rAxis > 0 ) {
        hemisphere = "right";
      } else {
        hemisphere = "left";
      }
    }
    const hemi = hemisphere.toLocaleLowerCase()[0];
    if( hemi === "l" ) {
      hemisphere = "Left";
    } else {
      hemisphere = "Right";
    }

    // get surface space
    // https://bids-specification.readthedocs.io/en/stable/appendices/coordinate-systems.html#image-based-coordinate-systems
    const transform = new Matrix4();

    let space;

    // Check whether the space information is embedded in the file name (BIDS format)
    const spaceParsed = surfaceType.toLocaleLowerCase().match(/[_]{0,1}space[_\-]([a-z0-9]+)([_\.]|$)/g);
    if( Array.isArray( spaceParsed ) && spaceParsed.length > 0 ) {
      space = spaceParsed[0].replaceAll(/(^[_]{0,1}space[_\-]|_$)/gi, "")
    } else if( g.isFreeSurferMesh ) {
      // FreeSurfer may have a little dinglebell at the file end, that indicates the center ras
      if( Array.isArray( g.tkrToScan ) && g.tkrToScan.length == 16 ) {
        transform.fromArray( g.tkrToScan );
        space = "scan";
      }
    } else if ( g.isGiftiMesh || g.isSTLMesh ) {
      // Assume the transform is already done in GIfTI
      space = "scan";
    }

    /*
    // MNI305
    fsaverage*, fsaverageSym*, MNI305
    // MNI152
    fsLR, MNI152*
    // T1
    scanner

     canvas.getTransforms("mni152_b")
        MNI305_tkrRAS: Object { elements: (16) [...] }
        Norig: Object { elements: (16) [...] }
        Torig: Object { elements: (16) [...] }
        tkrRAS_MNI305: Object { elements: (16) [...] }
        tkrRAS_Scanner: Object { elements: (16) [...] }
        xfm: Object { elements: (16) [...] }
    */
    if( typeof space === "string" ) {
      const subjectMatrices = canvas.getTransforms( subjectCode );
      if( space.startsWith("scan") ) {
        // Surface is in ScannerRAS, needs to be in tkrRAS
        transform.copy( subjectMatrices.tkrRAS_Scanner ).invert();
      } else if ( space.startsWith("fsaverage") || space.startsWith("mni305") ) {
        // Surface is in MNI305, needs to be in tkrRAS
        transform.copy( subjectMatrices.MNI305_tkrRAS );
      } else if ( space.startsWith("fsl") || space.startsWith("mni152") ) {
        // Surface is in MNI152, needs to be in tkrRAS (152 -> 305 -> tkr)
        transform.copy( CONSTANTS.MNI305_to_MNI152 ).invert()
          .premultiply( subjectMatrices.MNI305_tkrRAS );
      }
    }


    const param = {
      "name"    : `FreeSurfer ${ hemisphere } Hemisphere - ${ surfaceType } (${ subjectCode })`,
      "type"    : "free",
      "render_order"  : 1,
      "time_stamp"    : [],
      "position": [0,0,0],
      "trans_mat"     : transform,
      "disable_trans_mat" :false,
      "value"   : null,
      "clickable"     : false,
      "layer"   : CONSTANTS.LAYER_SYS_MAIN_CAMERA_8,
      "group"   : {
        "group_name": `Surface - Custom (${ subjectCode })`,
        "group_layer"   : 0,
        "group_position": [0,0,0]
      },
      "use_cache"     : false,
      "custom_info"   : "",
      "subject_code"  : subjectCode,
      "display_code"  : subjectCode,
      "keyframes"     : [],
      "hemisphere"    : hemisphere.toLocaleLowerCase(),
      "surface_type"  : surfaceType,
      "meshObject"    : g
    };

    const inst = new FreeMesh(param, canvas);
    // make sure subject array exists
    canvas.init_subject( inst.subject_code );
    inst.finish_init();
    return( inst );
  }
  return( new FreeMesh(g, canvas) );
}

export { gen_free };
