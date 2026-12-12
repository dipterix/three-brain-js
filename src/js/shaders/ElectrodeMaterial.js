import { Vector3 } from 'three';
import {
  MeshBasicNodeMaterial, MeshPhysicalNodeMaterial, 
  NodeMaterialObserver, RenderObjectRefreshType
} from 'three/webgpu';
import {
  Fn, If, Discard, select, uniform, texture, varying, attribute, uv, materialReference,
  positionGeometry, normalGeometry, diffuseColor, depth, frontFacing,
  vec2, vec3, vec4, float, abs, dot, normalize, length, min, mix, any, greaterThan, lessThan
} from 'three/tsl';
import {
  PLACEHOLDER_TEXTURE, textureBindingKey, nearPlaneOrigin, fragmentDepth
} from './nodeHelpers.js';

/**
 * Electrode materials (`geometry/electrode.js`), as node (TSL) subclasses of
 * three's Basic and Physical materials. On top of the base material they:
 *   - darken towards the silhouette (`darken`), or paint it black as an outline
 *     (`useOutline`), optionally only on contacts with values;
 *   - color a prototype through its data texture (`useDataTexture`), drawing
 *     its insulation (the texels no contact writes) at `setInsulationOpacity`
 *     and the lead outside the texture gray, at most 0.4 and never more opaque
 *     than the insulation, up to `setMaxRenderLength`; below
 *     `INSULATION_SEE_THROUGH`, its back faces are mixed half-way to gray;
 *   - hide contacts without values (`setHideInactives`; needs the per-instance
 *     `instanceActive` attribute, `useInactiveAlpha`);
 *   - draw in front of everything, or only their outlines (`setTranslucent`);
 *   - have three re-upload them when `uniforms` change (`ElectrodeMaterialObserver`).
 *
 * The silhouette test uses the geometry's own positions and normals, before an
 * `InstancedMesh`'s instance matrices, like the GLSL patch did, but per
 * fragment rather than per vertex.
 */

/**
 * Below this `Insulation Opacity`, a prototype's shaft also shows its far side
 * in the main view (`Electrode.pre_render` draws it double-sided; the side
 * views always do), and the shader mixes its back faces half-way to gray to
 * tell the far side from the near one.
 */
const INSULATION_SEE_THROUGH = 0.3;

/**
 * The uniforms as the shader reads them. three shares one shader between
 * electrode materials whose cache keys match, so a uniform node captured from
 * the material the shader was built for would be read for every electrode. The
 * shader reads each value from the material being drawn (`materialReference`)
 * instead. The data texture stays this material's own node, and
 * `customProgramCacheKey()` includes it, so only materials with the same
 * texture share a shader.
 */
function electrodeUniformNodes( uniforms ) {
  return {
    outlineThreshold  : materialReference( 'uniforms.outlineThreshold.value', 'float' ),
    dataTexture       : uniforms.dataTexture,
    darken            : materialReference( 'uniforms.darken.value', 'float' ),
    tangent           : materialReference( 'uniforms.tangent.value', 'vec3' ),
    maxLength         : materialReference( 'uniforms.maxLength.value', 'float' ),
    insulationOpacity : materialReference( 'uniforms.insulationOpacity.value', 'float' ),
  };
}

const _currentUniforms = [];

// `material.uniforms` as a flat list: numbers as they are, vectors by their
// components, textures by id and version
function readUniformValues( uniforms, out ) {
  out.length = 0;
  for( const name in uniforms ) {
    const value = uniforms[ name ].value;
    if( value && value.isTexture ) {
      // Avoid comparing large texture
      out.push( value.id, value.version );
    } else if( value && typeof value.toArray === "function" ) {
      // Vec3, Mat4, etc
      value.toArray( out, out.length );
    } else {
      out.push( value );
    }
  }
  return out;
}

// `Object.is`, so a NaN value does not force a refresh on every render
function sameValues( a, b ) {
  if( a.length !== b.length ) { return false; }
  for( let i = 0; i < a.length; i++ ) {
    if( !Object.is( a[ i ], b[ i ] ) ) { return false; }
  }
  return true;
}

/**
 * Decides, like three's observer, whether a render object must upload its
 * material again, and also watches `material.uniforms`.
 *
 * three r186 compares only the properties in its `refreshUniforms` list
 * (`color`, `opacity`, ...). The values `electrodeUniformNodes()` reads
 * (outline threshold, darken, tangent, length cutoff) and the data texture's
 * contents (its `version`) are not on it, so they would reach the GPU only when
 * something else refreshes the render object. The render object drawn first of
 * its observer in a render gets a SHARED refresh, which updates shared uniform
 * groups only, not the material's own uniforms or its textures.
 *
 * What was uploaded is recorded per render object, because each view draws a
 * material through render objects of its own (`ViewLighting`), and each one
 * holds its own uniform buffer.
 */
class ElectrodeMaterialObserver extends NodeMaterialObserver {

  constructor( builder ) {
    super( builder );
    // render object -> the `material.uniforms` values it last uploaded
    this._uploadedUniforms = new WeakMap();
  }

  needsRefresh( renderObject, nodeFrame ) {
    // three's own checks first, so its caches stay in sync
    const refreshType = super.needsRefresh( renderObject, nodeFrame );

    const current = readUniformValues( renderObject.material.uniforms, _currentUniforms );
    const uploaded = this._uploadedUniforms.get( renderObject );
    if( uploaded !== undefined && sameValues( uploaded, current ) ) {
      return refreshType;
    }

    // A FULL refresh uploads the current values. It must be exactly FULL:
    // the renderer only tests for FULL and SHARED.
    this._uploadedUniforms.set( renderObject, current.slice() );
    return RenderObjectRefreshType.FULL;
  }

}

// Silhouette terms, in model coordinates. `reflectProd` is formed per fragment
// from the interpolated normal and camera ray: formed at the vertices, it would
// be linear across each face, and on a coarse mesh the outline's inner edge
// would run in straight segments across the faces. The orthographic cameras
// make the ray linear in the position, so interpolating it is exact.
function createElectrodeVaryings( u ) {
  // the camera ray to this vertex; along a shaft (`tangent`), only its part
  // across the shaft, so the shaft's silhouette runs along its length
  const cameraRay = positionGeometry.sub( nearPlaneOrigin() );
  const hasTangent = length( u.tangent ).greaterThan( 0.5 );
  const rayAcross = select( hasTangent, cameraRay.sub( u.tangent.mul( dot( cameraRay, u.tangent ) ) ), cameraRay );
  return {
    // 1 facing the camera, 0 at the silhouette
    reflectProd             : abs( dot( normalize( varying( normalGeometry ) ), normalize( varying( rayAcross ) ) ) ),
    positionAlongTrajectory : varying( select( hasTangent, dot( positionGeometry, u.tangent ), float( 0.0 ) ) ),
  };
}

// Materials pass `reflectivity: 0`. The Physical node material has no
// `reflectivity`, only `ior`, which the WebGL material derived from it.
function toNodeParameters( material, parameters ) {
  if( !material.isMeshPhysicalNodeMaterial || parameters.reflectivity === undefined ) {
    return parameters;
  }
  const { reflectivity, ...rest } = parameters;
  rest.ior = ( 1 + 0.4 * reflectivity ) / ( 1 - 0.4 * reflectivity );
  return rest;
}

function makeElectrodeMaterial( SuperClass ) {
  class ElectrodeMaterial extends SuperClass {

    constructor( parameters = {} ) {
      super();
      this.isElectrodeMaterial = true;

      // named like the GLSL uniforms; every entry has a `.value`
      this.uniforms = {
        outlineThreshold  : uniform( 0 ),
        dataTexture       : texture( PLACEHOLDER_TEXTURE ),
        darken            : uniform( 0 ),

        // model direction for calculating outlines
        tangent           : uniform( new Vector3() ),

        // max length along the trajectory to show,
        // `tangent` must be set
        // -Inf ~ -0: show all
        // 0 ~ l: show max of l
        maxLength         : uniform( -1 ),

        // alpha of a prototype's insulation (`Insulation Opacity`); the lead
        // outside the data texture is drawn at most 0.4 and never above it
        insulationOpacity : uniform( 0.78 ),
      };
      this._uniformNodes = electrodeUniformNodes( this.uniforms );
      this._varyings = createElectrodeVaryings( this._uniformNodes );

      // shader switches (the GLSL defines); see `customProgramCacheKey()`
      this._useOutline = false;           // USE_OUTLINE
      this._outlineActiveOnly = false;    // OUTLINE_ACTIVE_ONLY
      this._alwaysDepth = false;          // ALWAYS_DEPTH
      this._outlineAlwaysDepth = false;   // OUTLINE_ALWAYS_DEPTH
      this._useInactiveAlpha = false;     // USE_INACTIVE_ALPHA
      this._hideInactive = false;         // HIDE_INACTIVE_CONTACTS
      this._useDataTexture = false;       // USE_DATATEXTURE

      this.setValues( toNodeParameters( this, parameters ) );
    }

    // `needsUpdate` only rebuilds the shader when this key changes; see
    // `SurfaceMaterial.customProgramCacheKey()`. The data texture is in it when
    // the shader samples it (see `electrodeUniformNodes()`).
    customProgramCacheKey() {
      const dataTexture = this.uniforms.dataTexture.value;
      return `${ super.customProgramCacheKey() },electrode:${ this._useOutline },` +
        `${ this._outlineActiveOnly },${ this._alwaysDepth },${ this._outlineAlwaysDepth },` +
        `${ this._useInactiveAlpha },${ this._hideInactive },${ this._useDataTexture },` +
        `${ this._useDataTexture ? dataTexture.uuid : '' }:${ textureBindingKey( dataTexture ) }`;
    }

    // see `ElectrodeMaterialObserver`
    setupObserver( builder ) {
      return new ElectrodeMaterialObserver( builder );
    }

    // sets a shader switch; rebuilds only when it changes
    _setSwitch( name, value ) {
      if( this[ name ] === value ) { return; }
      this[ name ] = value;
      this.needsUpdate = true;
    }

    useOutline( outlineThreshold, activeOnly = false ) {
      if( outlineThreshold > 0.01 ) {
        this.uniforms.outlineThreshold.value = outlineThreshold;
        this._setSwitch( '_useOutline', true );
      } else {
        this._setSwitch( '_useOutline', false );
      }

      // Only outline contacts that have values (requires `instanceActive`,
      // hence a no-op unless `useInactiveAlpha` is also on)
      this._setSwitch( '_outlineActiveOnly', !!activeOnly );
    }

    setTranslucent( level ) {
      // level = 0 or false: nothing is translucent, depth=always
      // level = 1 or true: contact is translucent, outline depth = always
      // level = 2: depth = always for all
      if( level === 0 || level === false ) {
        this._setSwitch( '_alwaysDepth', true );
        return;
      }

      this._setSwitch( '_alwaysDepth', false );

      if( level === 1 || level === true ) {
        // outline is always at the front
        this._setSwitch( '_outlineAlwaysDepth', true );
        return;
      }

      this._setSwitch( '_outlineAlwaysDepth', false );
    }

    useInactiveAlpha( enable ) {
      this._setSwitch( '_useInactiveAlpha', !!enable );
    }

    setHideInactives( hide ) {
      if( hide ) {
        // Lazily enable instanceActive attribute wiring and hiding
        this.useInactiveAlpha( true );
      }
      this._setSwitch( '_hideInactive', !!hide );
    }

    setMaxRenderLength( len ) {
      if( typeof len !== "number" ) { return; }

      if( !isFinite(len) || len <= 0 ) {
        len = -1;
      }

      this.uniforms.maxLength.value = len;
    }

    setInsulationOpacity( opacity ) {
      if( typeof opacity !== "number" || isNaN( opacity ) ) { return; }
      this.uniforms.insulationOpacity.value = Math.min( Math.max( opacity, 0 ), 1 );
    }

    setModelDirection( dir ) {
      this.uniforms.tangent.value.copy( dir ).normalize();
    }

    useDataTexture( texture, enabled = true ) {
      const previousTexture = this.uniforms.dataTexture.value;
      if( !texture ) {
        enabled = false;
      }

      if( previousTexture !== ( texture || PLACEHOLDER_TEXTURE ) ) {
        this.uniforms.dataTexture.value = texture || PLACEHOLDER_TEXTURE;
        if( previousTexture !== PLACEHOLDER_TEXTURE ) {
          previousTexture.dispose();
        }
        // another texture may bind differently
        this.needsUpdate = true;
      }

      this._setSwitch( '_useDataTexture', !!enabled );
    }

    setupDiffuseColor( builder ) {
      super.setupDiffuseColor( builder );

      // The GLSL patch replaced three's `color_fragment`, before opaque
      // materials get alpha 1, and read that alpha for the depth. `super` has
      // already set it here, so set it again afterwards.
      diffuseColor.assign( this._setupElectrodeColor( builder ) );
      if( builder.isOpaque() ) {
        diffuseColor.a.assign( 1.0 );
      }
    }

    _setupElectrodeColor( builder ) {
      const u = this._uniformNodes;
      const { reflectProd, positionAlongTrajectory } = this._varyings;
      const useDataTexture = this._useDataTexture;
      const useOutline = this._useOutline;
      const alwaysDepth = this._alwaysDepth;
      const outlineAlwaysDepth = this._outlineAlwaysDepth;
      const useInactiveAlpha = this._useInactiveAlpha;
      const hideInactive = useInactiveAlpha && this._hideInactive;
      const outlineActiveOnly = useInactiveAlpha && this._outlineActiveOnly;

      // like three's `setupDepth()`: only with a depth buffer to write to
      const renderTarget = builder.renderer.getRenderTarget();
      const hasDepthBuffer = renderTarget !== null ?
        renderTarget.depthBuffer === true : builder.renderer.depth === true;
      const writesDepth = ( this.depthWrite || this.depthTest ) && hasDepthBuffer;

      return Fn( () => {
        const color = vec4( diffuseColor ).toVar();

        if( useDataTexture ) {
          const vUv = uv();
          const texel = u.dataTexture.sample( vUv );
          color.mulAssign( texel );

          // insulation: `Electrode.updateColors()` writes contacts and markers
          // at alpha 255 over a fill of 200, so a texel below 255 is insulation
          If( texel.a.lessThan( 0.99 ), () => {
            color.a.assign( u.insulationOpacity );
          } );

          // the lead outside the texture: translucent gray, at most 0.4 and
          // never more opaque than the insulation, cut at `maxLength`
          If( any( greaterThan( vUv, vec2( 1.0001 ) ) ).or( any( lessThan( vUv, vec2( -0.0001 ) ) ) ), () => {
            const beyondCutoff = u.maxLength.greaterThan( 0.0 )
              .and( abs( positionAlongTrajectory ).greaterThan( u.maxLength ) );
            color.assign( vec4( vec3( 0.78125 ), select( beyondCutoff, 0.0, min( u.insulationOpacity, 0.4 ) ) ) );
          } );

          // see-through shaft: its far side, seen through the near one, is
          // mixed half-way to gray (before lighting, which lights a back face
          // like a front one)
          If( frontFacing.not().and( u.insulationOpacity.lessThan( INSULATION_SEE_THROUGH ) ), () => {
            color.rgb.assign( mix( color.rgb, vec3( 0.5 ), 0.5 ) );
          } );
        }

        color.rgb.assign( mix( color.rgb, vec3( 0.0 ), reflectProd.oneMinus().mul( u.darken ) ) );

        const isActive = useInactiveAlpha ?
          attribute( 'instanceActive', 'float' ).greaterThanEqual( 0.5 ) : null;
        if( hideInactive ) {
          If( isActive.not(), () => {
            Discard();
          } );
        }

        // depth: always in front (0) or where the fragment is
        const inFront = float( 0.0 );
        let fragmentDepthNode = alwaysDepth ? inFront : fragmentDepth();

        if( useOutline ) {
          let outlined = u.outlineThreshold.greaterThan( 0.001 )
            .and( reflectProd.lessThan( u.outlineThreshold ) );
          if( outlineActiveOnly ) {
            outlined = isActive.and( outlined );
          }
          If( outlined, () => {
            color.rgb.assign( vec3( 0.0 ) );
          } );
          if( alwaysDepth || outlineAlwaysDepth ) {
            fragmentDepthNode = select( outlined, inFront, fragmentDepthNode );
          }
        }

        if( writesDepth ) {
          // a fully transparent fragment (beyond `maxLength`) hides nothing
          depth.assign( select( color.a.lessThanEqual( 0.0001 ), float( 1.0 ), fragmentDepthNode ) ).toStack();
        }

        return color;
      } )();
    }

    copy( source ) {
      super.copy( source );
      for( const name in this.uniforms ) {
        const value = source.uniforms[ name ].value;
        if( value && value.isVector3 ) {
          this.uniforms[ name ].value.copy( value );
        } else {
          this.uniforms[ name ].value = value;
        }
      }
      this._useOutline = source._useOutline;
      this._outlineActiveOnly = source._outlineActiveOnly;
      this._alwaysDepth = source._alwaysDepth;
      this._outlineAlwaysDepth = source._outlineAlwaysDepth;
      this._useInactiveAlpha = source._useInactiveAlpha;
      this._hideInactive = source._hideInactive;
      this._useDataTexture = source._useDataTexture;
      return this;
    }
  }

  return ElectrodeMaterial;
}

const ElectrodeBasicMaterial = makeElectrodeMaterial( MeshBasicNodeMaterial );

const ElectrodePhysicalMaterial = makeElectrodeMaterial( MeshPhysicalNodeMaterial );

export { ElectrodeBasicMaterial, ElectrodePhysicalMaterial, INSULATION_SEE_THROUGH };
