import { AbstractThreeBrainObject } from './abstract.js';
import { Vector3, Matrix4, Color, Quaternion,
         Data3DTexture, NearestFilter, FloatType,
         RGBAFormat, RedFormat, UnsignedByteType, LinearFilter,
         Mesh, InstancedMesh,
         BoxGeometry, BufferGeometry, SphereGeometry,
         BufferAttribute,
         MeshPhysicalMaterial, MeshBasicMaterial,
         DoubleSide, FrontSide, SRGBColorSpace } from 'three';
import { MeshPhysicalNodeMaterial } from 'three/webgpu';
import { vertexColor } from 'three/tsl';
import { CONSTANTS } from '../core/constants.js';
import { get_or_default } from '../utils.js';
import { RayMarchingMaterial, VolumeCompositeMaterial } from '../shaders/VolumeShader.js';
import { fromDisplayColor } from '../shaders/nodeHelpers.js';
import { isoSurfaceFromColors } from '../Math/isoSurface.js';
import { FreeSurferMesh } from '../formats/FreeSurferMesh.js';
import { buildFlatKDTree } from '../Math/computeStreamlineToTargets.js'
import { computeGradientsFromRGBA } from '../Math/computeVolumeGradients.js';
import { getAnatomicalLabelFromPosition } from '../Math/getAnatomicalLabelFromPosition.js';
import { raycastVoxelVolume } from '../Math/raycast_volume2.js';
import { formatDataValue } from '../utils/formatDataValue.js';

const tmpVec3 = new Vector3();
const tmpMat4 = new Matrix4();


class DataCube2 extends AbstractThreeBrainObject {

  _filterDataContinuous( dataLB, dataUB, paletteLB, paletteUB ) {
    if( dataLB < this.__dataLB ) {
      dataLB = this.__dataLB;
    }
    if( dataUB > this.__dataUB ) {
      dataUB = this.__dataUB;
    }

    if( typeof paletteLB !== "number" ) {
      paletteLB = this.__paletteLB;
    } else {
      this.__paletteLB = paletteLB;
    }
    if( typeof paletteUB !== "number" ) {
      paletteUB = this.__paletteUB;
    } else {
      this.__paletteUB = paletteUB;
    }

    this._selectedDataValues.length = 2;
    this._selectedDataValues[ 0 ] = dataLB;
    this._selectedDataValues[ 1 ] = dataUB;

    // we want to threshold voxelData by dataLB and dataUB
    // and map values from paletteLB~paletteUB to lutMinColorID~lutMaxColorID
    const lutMinColorID = this.lutMinColorID,
          lutMaxColorID = this.lutMaxColorID;

    // calculate voxelData -> colorKey transform
    let data2ColorKeySlope = 1,
        // slope when colorkey is symmetric
        data2ColorKeySlopeNeg = 1,
        data2ColorKeyIntercept = 0,
        voxelValueToKeyIndex = null;
    if( this._canvas.get_state("symmetricColorDataCube2", false)  ) {
      let symValue = this._canvas.get_state("symmetricValueDataCube2", 0);
      if( typeof symValue !== "number" ) {
        symValue = 0;
      }
      data2ColorKeyIntercept = this.lutMinColorID;

      data2ColorKeySlope = (this.lutMaxColorID - this.lutMinColorID) / Math.abs(paletteUB - symValue);
      data2ColorKeySlopeNeg = - (this.lutMaxColorID - this.lutMinColorID) / Math.abs(paletteLB - symValue);

      voxelValueToKeyIndex = ( voxelValue ) => {
        let colorKey = 0;
        if( voxelValue >= symValue ) {
          colorKey = Math.round( (voxelValue - symValue) * data2ColorKeySlope + data2ColorKeyIntercept );
        } else {
          colorKey = Math.round( (voxelValue - symValue) * data2ColorKeySlopeNeg + data2ColorKeyIntercept );
        }
        if( colorKey < lutMinColorID ) {
          colorKey = lutMinColorID;
        } else if ( colorKey > lutMaxColorID ) {
          colorKey = lutMaxColorID;
        }
        return colorKey;
      }

    } else {
      data2ColorKeySlope = (this.lutMaxColorID - this.lutMinColorID) / (paletteUB - paletteLB);
      data2ColorKeyIntercept = (this.lutMinColorID + this.lutMaxColorID - data2ColorKeySlope * (paletteUB + paletteLB)) / 2.0;

      voxelValueToKeyIndex = ( voxelValue ) => {
        let colorKey = Math.round(voxelValue * data2ColorKeySlope + data2ColorKeyIntercept);
        if( colorKey < lutMinColorID ) {
          colorKey = lutMinColorID;
        } else if ( colorKey > lutMaxColorID ) {
          colorKey = lutMaxColorID;
        }
        return colorKey;
      }
    }

    const mapAlpha = this.lut.mapAlpha;
    const voxelData = this.voxelData;
    const lutMap = this.lutMap;
    const singleChannel = this.colorFormat === RedFormat;
    const voxelColor = this.voxelColor;

    const voxelIndexOffset = this._timeSlice * this.nVoxels;
    let voxelIndex = 0,
        boundingMinX = Infinity, boundingMinY = Infinity, boundingMinZ = Infinity,
        boundingMaxX = -Infinity, boundingMaxY = -Infinity, boundingMaxZ = -Infinity;
    let withinFilters, voxelValue, voxelColorKey;

    if( singleChannel ) {

      // voxel alpha value
      let voxelA;

      // The byte is the voxel's position on the color ramp, which the ray
      // march, the slice overlay and the ISO surface read: 1 at the lowest
      // color key, 255 at the highest (0 hides the voxel). It used to be the
      // key's red channel, which rises with the key only in a gray table; the
      // default continuous table runs blue-white-red, so its red reaches 255
      // halfway and the upper half of the window got one color.
      const keyRange = lutMaxColorID - lutMinColorID;
      const keyToByte = keyRange > 0 ? 254 / keyRange : 0;
      const lowestByte = keyRange > 0 ? 1 : 255;

      for ( let z = 0; z < this.modelShape.z; z++ ) {
        for ( let y = 0; y < this.modelShape.y; y++ ) {
          for ( let x = 0; x < this.modelShape.x; x++, voxelIndex++ ) {
            // no need to round up as this has been done in the constructor
            voxelValue = voxelData[ voxelIndex + voxelIndexOffset ];
            if( voxelValue < dataLB || voxelValue > dataUB || voxelValue === 0 ) {
              // hide this voxel as it's beyond threshold
              // 0 is treated as invalid as well
              voxelColor[ voxelIndex ] = 0;
            } else {
              voxelColorKey = voxelValueToKeyIndex( voxelValue );
              voxelA = lutMap[ voxelColorKey < 0 ? 0 : voxelColorKey ];

              // NOTICE: we expect consecutive integer color keys!
              if( voxelA === undefined ) {
                // This shouldn't happen if color keys are consecutive
                voxelColor[ voxelIndex ] = 0;
              } else {

                // never 0, which hides the voxel
                voxelColor[ voxelIndex ] = lowestByte +
                  Math.round( ( voxelColorKey - lutMinColorID ) * keyToByte );

                // set bounding box
                if( boundingMinX > x ) { boundingMinX = x; }
                if( boundingMinY > y ) { boundingMinY = y; }
                if( boundingMinZ > z ) { boundingMinZ = z; }
                if( boundingMaxX < x ) { boundingMaxX = x; }
                if( boundingMaxY < y ) { boundingMaxY = y; }
                if( boundingMaxZ < z ) { boundingMaxZ = z; }

              }
            }
          }
        }
      }

      /*
      if( this.lutAutoRescale ) {
        this.object.material.uniforms.singleChannelColorRangeLB.value =
          (dataLB - this.__dataLB) * data2ColorKeySlope / (this.lutMaxColorID - this.lutMinColorID);

        this.object.material.uniforms.singleChannelColorRangeUB.value =
          (dataUB - this.__dataLB) * data2ColorKeySlope / (this.lutMaxColorID - this.lutMinColorID);
      }
      */
    } else {

      // voxel RGBA value
      let voxelRGBA;
      for ( let z = 0; z < this.modelShape.z; z++ ) {
        for ( let y = 0; y < this.modelShape.y; y++ ) {
          for ( let x = 0; x < this.modelShape.x; x++, voxelIndex++ ) {

            // no need to round up as this has been done in the constructor
            voxelValue = voxelData[ voxelIndex + voxelIndexOffset ];
            if( voxelValue < dataLB || voxelValue > dataUB) {
              // hide this voxel as it's beyong threshold
              voxelColor[ voxelIndex * 4 + 3 ] = 0;
            } else {
              voxelColorKey = voxelValueToKeyIndex( voxelValue );
              voxelRGBA = lutMap[ voxelColorKey < 0 ? 0 : voxelColorKey ];

              // NOTICE: we expect consecutive integer color keys!
              if( voxelRGBA === undefined ) {
                // This shouldn't happen if color keys are consecutive
                voxelColor[ voxelIndex * 4 + 3 ] = 0;
              } else {

                voxelColor[ voxelIndex * 4 ] = voxelRGBA.R;
                voxelColor[ voxelIndex * 4 + 1 ] = voxelRGBA.G;
                voxelColor[ voxelIndex * 4 + 2 ] = voxelRGBA.B;

                if( mapAlpha ) {
                  voxelColor[ voxelIndex * 4 + 3 ] = voxelRGBA.A;
                } else {
                  voxelColor[ voxelIndex * 4 + 3 ] = 255;
                }

                // set bounding box
                if( boundingMinX > x ) { boundingMinX = x; }
                if( boundingMinY > y ) { boundingMinY = y; }
                if( boundingMinZ > z ) { boundingMinZ = z; }
                if( boundingMaxX < x ) { boundingMaxX = x; }
                if( boundingMaxY < y ) { boundingMaxY = y; }
                if( boundingMaxZ < z ) { boundingMaxZ = z; }

              }
            }

          }
        }
      }

    }

    this.object.material.uniforms.bounding.value = Math.min(
      Math.max(
        boundingMaxX / this.modelShape.x - 0.5,
        boundingMaxY / this.modelShape.y - 0.5,
        boundingMaxZ / this.modelShape.z - 0.5,
        0.5 - boundingMinX / this.modelShape.x,
        0.5 - boundingMinY / this.modelShape.y,
        0.5 - boundingMinZ / this.modelShape.z,
        0.0
      ),
      0.5
    );

    this.colorTexture.needsUpdate = true;

    // Update gradient texture when color changes
    // this._updateGradientTexture();

  }
  _filterDataDiscrete( selectedDataValues ) {

    if( Array.isArray( selectedDataValues ) ){

      // discrete color keys
      this._selectedDataValues.length = 0;
      let dataValue;

      for( let jj = 0; jj < selectedDataValues.length; jj++ ) {
        dataValue = selectedDataValues[ jj ];
        if( dataValue <= this.lutMinColorID ) {
          this._selectedDataValues.length = 0;
          break;
        }
        this._selectedDataValues[ dataValue ] = true;
      }
      if( this._selectedDataValues.length === 0 ) {
        // Fix 2026-06: this used to be dataValue < this.lutMaxColorID
        // Then the bug is the max color is never shown
        // This is a bug, need to use `<=`
        // For this.lutMinColorID + 1, I need to think more carefully
        for( dataValue = this.lutMinColorID + 1;
              dataValue <= this.lutMaxColorID; dataValue++ ) {
          this._selectedDataValues[ dataValue ] = true;
        }
      }
    }

    const mapAlpha = this.lut.mapAlpha;
    const voxelData = this.voxelData;
    const lutMap = this.lutMap;
    const singleChannel = this.colorFormat === RedFormat;
    const voxelColor = this.voxelColor;

    const voxelIndexOffset = this._timeSlice * this.nVoxels;
    let voxelIndex = 0,
        boundingMinX = Infinity, boundingMinY = Infinity, boundingMinZ = Infinity,
        boundingMaxX = -Infinity, boundingMaxY = -Infinity, boundingMaxZ = -Infinity;
    let withinFilters, voxelValue;

    if( singleChannel ) {

      // voxel alpha value
      let voxelA;

      for ( let z = 0; z < this.modelShape.z; z++ ) {
        for ( let y = 0; y < this.modelShape.y; y++ ) {
          for ( let x = 0; x < this.modelShape.x; x++, voxelIndex++ ) {

            // no need to round up as this has been done in the constructor
            voxelValue = voxelData[ voxelIndex + voxelIndexOffset ];
            if( voxelValue <= this.lutMinColorID ) {
              // special: always hide this voxel
              voxelColor[ voxelIndex ] = 0;
            } else {

              voxelA = lutMap[ voxelValue ];
              withinFilters = this._selectedDataValues[ voxelValue ];

              if( voxelA !== undefined && withinFilters ) {
                // this voxel should be displayed
                voxelColor[ voxelIndex ] = voxelA.R;

                // set bounding box
                if( boundingMinX > x ) { boundingMinX = x; }
                if( boundingMinY > y ) { boundingMinY = y; }
                if( boundingMinZ > z ) { boundingMinZ = z; }
                if( boundingMaxX < x ) { boundingMaxX = x; }
                if( boundingMaxY < y ) { boundingMaxY = y; }
                if( boundingMaxZ < z ) { boundingMaxZ = z; }
              } else {
                voxelColor[ voxelIndex ] = 0;
              }

            }

          }
        }
      }
    } else {

      // voxel RGBA value
      let voxelRGBA;
      for ( let z = 0; z < this.modelShape.z; z++ ) {
        for ( let y = 0; y < this.modelShape.y; y++ ) {
          for ( let x = 0; x < this.modelShape.x; x++, voxelIndex++ ) {

            // no need to round up as this has been done in the constructor
            voxelValue = voxelData[ voxelIndex + voxelIndexOffset ];
            if( voxelValue <= this.lutMinColorID ) {
              // special: always hide this voxel
              voxelColor[ voxelIndex * 4 + 3 ] = 0;
            } else {

              voxelRGBA = lutMap[ voxelValue ];
              withinFilters = this._selectedDataValues[ voxelValue ];

              if( voxelRGBA !== undefined && withinFilters ) {
                // this voxel should be displayed
                voxelColor[ voxelIndex * 4 ] = voxelRGBA.R;
                voxelColor[ voxelIndex * 4 + 1 ] = voxelRGBA.G;
                voxelColor[ voxelIndex * 4 + 2 ] = voxelRGBA.B;

                if( mapAlpha ) {
                  voxelColor[ voxelIndex * 4 + 3 ] = voxelRGBA.A;
                } else {
                  voxelColor[ voxelIndex * 4 + 3 ] = 255;
                }
                // set bounding box
                if( boundingMinX > x ) { boundingMinX = x; }
                if( boundingMinY > y ) { boundingMinY = y; }
                if( boundingMinZ > z ) { boundingMinZ = z; }
                if( boundingMaxX < x ) { boundingMaxX = x; }
                if( boundingMaxY < y ) { boundingMaxY = y; }
                if( boundingMaxZ < z ) { boundingMaxZ = z; }
              } else {
                voxelColor[ voxelIndex * 4 + 3 ] = 0;
              }

            }

          }
        }
      }

    }

    this.object.material.uniforms.bounding.value = Math.min(
      Math.max(
        boundingMaxX / this.modelShape.x - 0.5,
        boundingMaxY / this.modelShape.y - 0.5,
        boundingMaxZ / this.modelShape.z - 0.5,
        0.5 - boundingMinX / this.modelShape.x,
        0.5 - boundingMinY / this.modelShape.y,
        0.5 - boundingMinZ / this.modelShape.z,
        0.0
      ),
      0.5
    );
    this.colorTexture.needsUpdate = true;

    // Update gradient texture when color changes
    // this._updateGradientTexture();

  }

  /**
   * Compute and update gradient texture for pre-computed normals
   * This is called after voxelColor updates (e.g., during thresholding)
   */
  async _updateGradientTexture() {
    if (!this.usePrecomputedGradients) {
      return;
    }

    // Only compute gradients for multi-channel data (where lighting is used)
    if (this.nColorChannels < 1) {
      return;
    }

    // Prepare arguments for worker
    const voxelColor = this.voxelColor;
    const width = this.modelShape.x;
    const height = this.modelShape.y;
    const depth = this.modelShape.z;
    const nChannels = this.nColorChannels;

    try {
      // Use app.invokeWorker to run in worker thread with fallback
      const gradientData = await this._canvas._app.invokeWorker({
        name: "computeVolumeGradients",
        args: [ voxelColor, width, height, depth, nChannels ],
        fallback: () => computeGradientsFromRGBA( voxelColor, width, height, depth, nChannels ),
        timeOut: 60000  // 60s for large volumes
      });

      // disposed while the worker computed: a texture made now would never be
      // disposed
      if( this._disposed ) { return; }

      // Create or update gradient texture
      if (this.gradientTexture === null) {
        this.gradientTexture = new Data3DTexture(
          gradientData,
          this.modelShape.x,
          this.modelShape.y,
          this.modelShape.z
        );
        this.gradientTexture.minFilter = LinearFilter;
        this.gradientTexture.magFilter = LinearFilter;
        this.gradientTexture.format = RGBAFormat;
        this.gradientTexture.type = UnsignedByteType;
        this.gradientTexture.unpackAlignment = 1;

        // Update material to use gradient texture
        if (this.object && this.object.material) {
          this.object.material.gradientMap = this.gradientTexture;
        }
      } else {
        // Update existing texture data
        this.gradientTexture.image.data = gradientData;
      }

      this.gradientTexture.needsUpdate = true;

    } catch (error) {
      // `invokeWorker` falls back to `computeGradientsFromRGBA` on this thread
      // whenever the worker cannot do it, so reaching here means the
      // computation itself failed (an allocation on a very large volume, say).
      // Give up on precomputed gradients for this volume and let the shader
      // take central differences instead.
      console.warn('Failed to compute gradient texture:', error);
      this.usePrecomputedGradients = false;
    }
  }

  /*
  _computeISOSurfaceUnnormalized( lowerBound, upperBound ) {
    // This function operates on the original data, not the normalized data

    const voxelData = this.voxelData;
    const modelShape = this.modelShape;

    // Voxel IJK index to world coordinate
    const vox2world = new Matrix4().copy( this.model2vox ).invert().premultiply( this._transform );

    return isoSurface({
      density     : voxelData,
      shape       : modelShape,
      lowerBound  : lowerBound,
      upperBound  : upperBound,
      vox2world   : vox2world
    });
  }
  */

  /**
   * Rebuild the nearest-point tree over every above-threshold voxel, used to
   * colour streamlines by their distance to this volume.
   *
   * Asynchronous: the tree build is O(n log n) and used to run inline, freezing
   * the viewer for seconds on a large ROI (2.3s at 400k points). The voxel scan
   * still happens here -- it needs the volume, which is far too large to ship to
   * a worker -- but it now fills a packed `Float32Array` instead of allocating a
   * `Vector3` per hit, and only the build crosses the thread boundary.
   *
   * @returns {Promise<Object|null>} The tree, or `null` when nothing passes.
   */
  async updatedKDTree() {
    const colorNChannel = this.colorFormat === RedFormat ? 1 : 4;
    const modelShape = this.modelShape;
    const voxelColor = this.voxelColor;
    const nVoxels = modelShape.x * modelShape.y * modelShape.z;

    // Count before allocating: a growable array would churn tens of megabytes
    // on a large ROI, which is most of what this method used to cost.
    let nPoints = 0;
    for( let idx = 0; idx < nVoxels; idx++ ) {
      if( voxelColor[ (idx + 1) * colorNChannel - 1 ] > 0 ) { nPoints++; }
    }

    // Guards against an older, slower build landing after a newer one.
    const generation = ( this._kdtreeGeneration ?? 0 ) + 1;
    this._kdtreeGeneration = generation;

    if( nPoints === 0 ) {
      this._kdtree = null;
      return this._kdtree;
    }

    const vox2world = new Matrix4()
      .copy( this.model2vox ).invert()
      .premultiply( this._transform );

    const points = new Float32Array( nPoints * 3 );
    let ptr = 0;
    for( let k = 0; k < modelShape.z; k++ ) {
      for( let j = 0; j < modelShape.y; j++ ) {
        for( let i = 0; i < modelShape.x; i++ ) {
          const idx = i + modelShape.x * (j + modelShape.y * k);
          if( voxelColor[ (idx + 1) * colorNChannel - 1 ] > 0 ) {
            tmpVec3.set(i, j, k).applyMatrix4( vox2world ).toArray( points, ptr );
            ptr += 3;
          }
        }
      }
    }

    const buildLocally = () => {
      const tree = buildFlatKDTree( points );
      return { points : tree.points, order : tree.order };
    };

    let built;
    const app = this._canvas._app;
    if( app && typeof app.invokeWorker === "function" ) {
      try {
        built = await app.invokeWorker({
          name : "buildPointKDTree",
          args : [ points ],
          fallback : buildLocally,
          timeOut : 60000,
        });
      } catch (e) {
        // quiet for the same reason as `buildBoundsTreeAsync`: the fallback
        // already ran for every recoverable case
        console.debug( `DataCube2: building the distance tree for [${ this.name }] on the main thread.`, e );
        built = buildLocally();
      }
    } else {
      built = buildLocally();
    }

    // a newer build started while this one was in flight
    if( this._kdtreeGeneration !== generation ) { return this._kdtree; }

    this._kdtree = buildFlatKDTree( built.points, built.order );
    return this._kdtree;
  }

  getMaxComponents() {
    return (this.voxelData.length / this.nVoxels);
  }

  /**
   * Never joins the raycaster layer.
   *
   * The box this volume is drawn on is not where the voxels are, so a surface
   * hit on it means nothing. `focusModePick` asks the *active* volume for
   * `intersectRay()` instead, which keeps voxel picking on one code path.
   */
  updateFocusMode({ mode, objectType } = {}) {
    return;
  }

  /**
   * First non-transparent voxel this ray crosses.
   *
   * `vox2world` is built from `model2vox`, not from `modelShape`: for NIfTI and
   * MGH volumes the format class recomputes `model2vox` against the *trimmed*
   * shape in `trimToBoundingBox()` while the affine absorbs the offsets, so
   * deriving it from `(shape-1)/2` here would be silently wrong for every
   * trimmed volume. The same expression is used by `updatedKDTree` and
   * `cloneForExporter`.
   *
   * @param {Ray} ray - world-space ray
   * @returns {{ instance, object, point, distance, voxelIndex }|undefined}
   */
  intersectRay( ray ) {
    if( !ray || !this.object ) { return; }

    // Only `normal` and `main camera` put the voxels in front of the main
    // camera, and that camera casts the pick ray. `side camera` draws them in
    // the slice views alone, and `anat. slices` composites them onto
    // `DataCube`'s slice planes -- where `DataCube.getInfoText` reports them
    // through `getValueFromPosition` instead. `object.visible` is not usable
    // here: `pre_render` clears it for the side-canvas pass.
    switch( this._display_mode ) {
      case "hidden":
      case "side camera":
      case "anat. slices":
        return;
    }
    if( this.forceVisible === false ) { return; }
    if( !this.voxelColor ) { return; }

    const vox2world = new Matrix4()
      .copy( this.model2vox ).invert()
      .premultiply( this._transform );

    const hit = raycastVoxelVolume({
      origin          : ray.origin,
      direction       : ray.direction,
      vox2world       : vox2world,
      shape           : this.modelShape,
      voxelColor      : this.voxelColor,
      nColorChannels  : this.nColorChannels,
    });

    if( !hit ) { return; }

    return {
      instance   : this,
      object     : this.object,
      point      : hit.point,
      distance   : ray.origin.distanceTo( hit.point ),
      voxelIndex : hit.index.clone(),
    };
  }

  /**
   * This volume's value at a world position, formatted for display but without
   * a line label, or undefined when the position resolves to nothing.
   *
   * Split out of `getInfoText` so `DataCube` can ask for it: in `anat. slices`
   * (and in `normal` / `main camera`) this volume is composited onto the slice
   * planes, so the slice is what the ray hits and the slice has to be able to
   * report what is painted on it.
   *
   * Reads `voxelData`, the raw array, so the answer ignores the
   * `Voxel Min`/`Max` threshold and the `Voxel Label` filter -- both of those
   * act on `voxelColor`.
   *
   * @param {Vector3} worldPosition
   * @returns {string|undefined}
   */
  getValueFromPosition( worldPosition ) {
    if( !worldPosition ) { return; }

    // Continuous data is an intensity, not a label id: putting it through the
    // FreeSurfer LUT would name an unrelated structure (a T1 voxel of 17 comes
    // back "Left-Hippocampus"). The crosshair readout already resolves
    // world -> voxel for this volume, so reuse it and report the same number
    // the slice footer shows.
    if( this.isDataContinuous ) {
      const text = this.getCrosshairValue( worldPosition );
      return text === "" ? undefined : text;
    }

    // For an atlas this resolves the LUT and, where the exact voxel is
    // unlabelled, the nearest labelled neighbour -- which is what you want on a
    // structure boundary.
    const anatomical = getAnatomicalLabelFromPosition( this._canvas, worldPosition, this );
    if( !anatomical || anatomical.index === undefined ) { return; }
    if( typeof anatomical.label === "string" && anatomical.label !== "Unknown" ) {
      return `${ anatomical.label } [${ anatomical.index }]`;
    }
    return formatDataValue( anatomical.index );
  }

  /**
   * Focus-mode info lines. Like `DataCube` there is no `index` line: volumes are
   * trimmed on load, so a voxel index would not refer to anything the user can
   * look up.
   */
  getInfoText( type, hit ) {
    switch ( type ) {

      case "type":
        return `Type:      Voxel - 3D volume`;

      case "display": {
        if( !hit || !hit.point ) { return; }
        const value = this.getValueFromPosition( hit.point );
        if( value === undefined ) { return; }
        return `Display:   ${ value }`;
      }

      case "name":
        return this.name;

      // an unanswered key contributes no line
      default:
        return;
    }
  }

  get componentIndex() {
    return this._timeSlice ?? 0;
  }

  set componentIndex(v) {
    if( typeof v !== "number" ) {
      throw "Cannot set (f)MRI component index to be non-number."
    }
    const maxComponents = this.getMaxComponents();
    v = Math.floor(v);
    if( isNaN(v) || v < 0 ) {
      v = 0;
    } else if (v >= maxComponents) {
      v = maxComponents - 1;
    }
    this._timeSlice = v;
    this.updatePalette();
  }

  createISOSurface () {
    // const surfaceParams = this._computeISOSurfaceUnnormalized( lowerBound, upperBound );
    const singleChannel = this.colorFormat === RedFormat;
    const voxelColor = this.voxelColor;
    // Voxel IJK index to model coordinate (not world)
    const vox2model = new Matrix4().copy( this.model2vox ).invert(); //.premultiply( this._transform );

    // Get gradient data if available (for pre-computed normals)
    const gradientData = this.gradientTexture?.image?.data ?? null;

    const surfaceParams = isoSurfaceFromColors({
      colorVolume    : voxelColor,
      shape          : this.modelShape,
      colorSize      : singleChannel ? 1 : 4,
      vox2world      : vox2model,
      offset         : 0,
      volumeGradient : gradientData
    });

    // need at least 3 vertices to create a surface
    if( surfaceParams.nVerts < 3 ) {
      if( this.isoSurface ) {
        this.isoSurface.isInvalid = true;
        this._canvas.needsUpdate = true;
      }
      return;
    }

    const position = new Float32Array( surfaceParams.position );
    const index = new Uint32Array( surfaceParams.index );

    // migrate colors
    const color = new Uint8Array( surfaceParams.nVerts * 4 ).fill(255);

    if( singleChannel ) {
      const colorPalette = this.object.material.uniforms.colorRampPalette.value.image,
            nColors = colorPalette.width,
            keyColors = colorPalette.data;

      let colorKey, colorKeyIdx;
      for( let i = 0; i < surfaceParams.nVerts; i++ ) {
        const i4 = i * 4;

        // `voxelColor` stores the ramp position as a byte; the bounds checks
        // below are against a 0-1 key, as they were when this attribute held
        // floats. Without the /255 every non-zero key takes the `>= 1` branch
        // and the whole surface ends up the last ramp color.
        colorKey = surfaceParams.color[ i * 3 ] / 255;

        if( colorKey <= 0 ) {

          color[ i4 ] = keyColors[ 0 ];
          color[ i4 + 1 ] = keyColors[ 1 ];
          color[ i4 + 2 ] = keyColors[ 2 ];

        } else if ( colorKey >= 1 ) {

          const cidx = nColors * 4 - 4;

          color[ i4 ] = keyColors[ cidx ];
          color[ i4 + 1 ] = keyColors[ cidx + 1 ];
          color[ i4 + 2 ] = keyColors[ cidx + 2 ];

        } else {
          colorKey *= nColors;
          colorKeyIdx = Math.floor( colorKey ) * 4;
          /*alpha = colorKey - colorKeyIdx;

          color[ i4 ] = (  keyColors[ colorKeyIdx * 4 ] * (1. - alpha) +
                              keyColors[ colorKeyIdx * 4 + 4 ] * alpha );
          color[ i4 + 1 ] = (  keyColors[ colorKeyIdx * 4 + 1 ] * (1. - alpha) +
                                  keyColors[ colorKeyIdx * 4 + 5 ] * alpha );
          color[ i4 + 2 ] = (  keyColors[ colorKeyIdx * 4 + 2 ] * (1. - alpha) +
                                  keyColors[ colorKeyIdx * 4 + 6 ] * alpha );
                                  */

          color[ i4 ] = keyColors[ colorKeyIdx ];
          color[ i4 + 1 ] = keyColors[ colorKeyIdx + 1 ];
          color[ i4 + 2 ] = keyColors[ colorKeyIdx + 2 ];

        }

      }
    } else {
      for( let i = 0; i < surfaceParams.nVerts; i++ ) {
        const i4 = i * 4;
        color[ i4 ] = surfaceParams.color[ i * 3 ];
        color[ i4 + 1 ] = surfaceParams.color[ i * 3 + 1 ];
        color[ i4 + 2 ] = surfaceParams.color[ i * 3 + 2 ];
      }
    }

    const geometry = new BufferGeometry();
    geometry.setIndex( new BufferAttribute(index, 1, false) );
    geometry.setAttribute( 'position', new BufferAttribute(position, 3) );
    geometry.setAttribute( 'color', new BufferAttribute(color, 4, true) );

    // Use pre-computed normals from gradient volume if available, otherwise compute from geometry
    // if( surfaceParams.normal && surfaceParams.normal.length === surfaceParams.nVerts * 3 ) {
    //   const normals = new Float32Array( surfaceParams.normal );
    //   geometry.setAttribute( 'normal', new BufferAttribute(normals, 3) );
    // }
    geometry.computeVertexNormals()

    if( this.isoSurface ) {
      const oldGeometry = this.isoSurface.geometry;
      this.isoSurface.geometry = geometry;
      this.isoSurface.isInvalid = undefined;
      oldGeometry.dispose();
    } else {
      // The `color` attribute holds the display (sRGB) bytes every other
      // consumer of `voxelColor` and `colorRampPalette` composites with, but
      // three reads a `color` attribute as working (linear) values, so the
      // shader decodes it. Decoding here rather than on the CPU keeps the full
      // precision of the LUT: 8-bit linear collapses 256 sRGB codes into 183
      // and drops the darkest labels below the thresholds elsewhere.
      // `vertexColors` stays false only so `NodeMaterial` does not multiply the
      // attribute in a second time; `vertexColor()` binds it regardless.
      const material = new MeshPhysicalNodeMaterial({
        'transparent' : true,
        'side': FrontSide,
        'vertexColors' : false,
        'forceSinglePass' : false,
        // 'reflectivity' : 0,
        'flatShading' : false,
        'roughness' : 0.3,
        'ior' : 1.6,
        'clearcoat' : 0,
        'clearcoatRoughness' : 1,
        'specularIntensity' : 1
      })
      const isoColor = fromDisplayColor( vertexColor() );
      material.colorNode = isoColor;

      // The physical BRDF divides by PI, so with ambient 0.3 and directional 1.5
      // the lit diffuse never exceeds 0.573 of the albedo and the ISO surface
      // reads much darker than the ray-marched volume it stands in for. Lift it
      // with an emissive term rather than a white pedestal: emissive adds the
      // voxel's own color, so the labels keep their saturation. 0.35 was matched
      // against the ray-marched atlas -- mean luminance 106.7 vs its 103.3, at
      // the same mean saturation.
      material.emissiveNode = isoColor.rgb.mul( 0.35 );

      this.isoSurface = new Mesh( geometry, material );
      this.isoSurface.layers.set( CONSTANTS.LAYER_SYS_MAIN_CAMERA_8 );
      this.isoSurface.renderOrder = CONSTANTS.RENDER_ORDER.DataCube2ISOSurface;
      this.object.add( this.isoSurface );
    }

    this._canvas.needsUpdate = true;
  }

  createVectorFieldMesh() {
    /**
     * Image will be treated as tractography (vector field)
     * Without checking, the data should be C x R x S x 3
     *
     * FIXME: Figure out the coords of vector space (in native voxel or ras?)
     */
    const vox2world = new Matrix4().copy( this.model2vox ).invert().premultiply( this._transform );
    const vox2scan = vox2world.clone().premultiply( this.tkrToScan );
    const scan2world = this.tkrToScan.clone().invert();

    const voxelData = this.voxelData;

    const nVoxels = this.nVoxels;

    if(voxelData.length < nVoxels * 3) {
      throw new Error("The volume is not a 3D vector field.");
    }

    const tmpVec3 = new Vector3();
    const tmpDir = new Vector3();
    const tmpMat4 = new Matrix4();
    const tmpColor = new Color();
    const eMat4 = tmpMat4.elements;
    const v1 = new Vector3();
    const v2 = new Vector3();

    const geometry = new SphereGeometry( 1, 10, 6 );
    geometry.applyMatrix4( tmpMat4.makeScale(0.3, 0.3, 1) )
    const material = new MeshBasicMaterial({ transparent: true });
    const mesh = new InstancedMesh(geometry, material, nVoxels);

    let voxelIndex = 0;
    let vectorCount = 0;
    for ( let z = 0; z < this.modelShape.z; z++ ) {
      for ( let y = 0; y < this.modelShape.y; y++ ) {
        for ( let x = 0; x < this.modelShape.x; x++, voxelIndex++ ) {
          // no need to round up as this has been done in the constructor

          tmpDir.set(
            voxelData[ voxelIndex ],
            voxelData[ voxelIndex + nVoxels ],
            voxelData[ voxelIndex + nVoxels * 2 ]
          );

          if( tmpDir.lengthSq() < 0.25 ) { continue; }

          tmpDir.normalize();

          tmpColor.set( Math.abs(tmpDir.x), Math.abs(tmpDir.y), Math.abs(tmpDir.z) );

          // color
          mesh.setColorAt ( vectorCount, tmpColor );

          // rotation
          if( tmpDir.z >= 0.9999) {
            tmpMat4.identity();
          } else if ( tmpDir.z <= -0.9999 ) {
            tmpMat4.makeScale(-1, 1, -1);
          } else {
            v1.set(0, 0, 1).cross( tmpDir ).normalize();
            v2.copy( tmpDir ).cross( v1 );
            tmpMat4.makeBasis( v1, v2, tmpDir );
          }

          tmpVec3.set(x, y, z).applyMatrix4( vox2scan );
          tmpMat4.setPosition( tmpVec3 ).premultiply( scan2world );
          mesh.setMatrixAt( vectorCount, tmpMat4 );

          vectorCount++;
        }
      }
    }

    mesh.count = vectorCount;
    mesh.instanceColor.needsUpdate = true;
    mesh.instanceMatrix.needsUpdate = true;

    return mesh;

  }

  cloneForExporter({
    target = CONSTANTS.RENDER_CANVAS.main,
    materialModifier = {}
  } = {}) {

    if( !this.object ) { return null; }
    if( this.forceVisible === false ) { return null; }
    if( !this.forceVisible && !this.object.visible ) { return null; }

    if( !this.isoSurface || this.isoSurface.isInvalid ) {
      this.createISOSurface();
    }
    if( !this.isoSurface || this.isoSurface.isInvalid ) { return null; }

    // `clone()` would share the live geometry, and its `color` attribute holds
    // the display (sRGB) bytes the ISO material decodes in its shader. glTF's
    // COLOR_0 is linear and the exporter cannot carry a `colorNode`, so bake
    // the decode into a copy. Floats, not bytes: 8-bit linear merges the
    // darkest labels.
    const geometry = this.isoSurface.geometry.clone();
    const displayColor = geometry.getAttribute( 'color' );

    if( displayColor ) {
      const linearColor = new Float32Array( displayColor.count * 4 );
      const tmpColor = new Color();

      for( let i = 0; i < displayColor.count; i++ ) {
        tmpColor.setRGB(
          displayColor.getX( i ), displayColor.getY( i ), displayColor.getZ( i ),
          SRGBColorSpace );
        linearColor[ i * 4 ] = tmpColor.r;
        linearColor[ i * 4 + 1 ] = tmpColor.g;
        linearColor[ i * 4 + 2 ] = tmpColor.b;
        linearColor[ i * 4 + 3 ] = displayColor.getW( i );
      }

      geometry.deleteAttribute( 'color' );
      geometry.setAttribute( 'color', new BufferAttribute( linearColor, 4 ) );
    }

    // `GLTFExporter` only understands the stock materials -- it keys off
    // `isMeshStandardMaterial`, which the node materials do not set -- so the
    // export carries a plain one built from the live material's values. The
    // attribute is linear now, so this one reads it the ordinary way.
    const source = this.isoSurface.material;
    const material = Object.assign( new MeshPhysicalMaterial({
      'transparent'        : source.transparent,
      'side'               : source.side,
      'vertexColors'       : true,
      'forceSinglePass'    : source.forceSinglePass,
      'flatShading'        : source.flatShading,
      'roughness'          : source.roughness,
      'ior'                : source.ior,
      'clearcoat'          : source.clearcoat,
      'clearcoatRoughness' : source.clearcoatRoughness,
      'specularIntensity'  : source.specularIntensity
    }), materialModifier );

    const mesh = new Mesh( geometry, material );
    mesh.layers.set( CONSTANTS.LAYER_SYS_MAIN_CAMERA_8 );
    mesh.applyMatrix4( this.object.matrixWorld );

    return mesh;
  }

  _onSetVoxelRenderDistance = (event) => {
    let dist = 1000.0;
    if( typeof event.detail.distance === "object" ) {
      dist = event.detail.distance.near;
      if( dist < 0 ) {
        dist = -dist;
      }
    }
    // FIXME
    // this.object.material.uniforms.maxRenderDistance.value = dist;
  }

  async updatePalette( selectedDataValues ){
    if( this._holdePalette ) {
      return;
    }

    if( this.isDataContinuous ) {

      if( !Array.isArray( selectedDataValues ) ) {
        selectedDataValues = this._selectedDataValues;
      }
      let lb, ub;
      if( selectedDataValues.length >= 2 ) {
        /*lb = selectedDataValues[ 0 ];
        ub = selectedDataValues[ 1 ];*/
        lb = Math.min(...selectedDataValues);
        ub = Math.max(...selectedDataValues);
      } else {
        lb = this.lutMinColorID;
        ub = this.lutMaxColorID;
      }

      // set time slice
      this._filterDataContinuous( lb, ub );

    } else {

      if( !Array.isArray( selectedDataValues ) ) {
        selectedDataValues = this._selectedDataValues;
      }
      this._filterDataDiscrete( selectedDataValues );

    }
  }

  constructor(g, canvas){


    super( g, canvas );

    // this._params is g
    // this.name = this._params.name;
    // this.group_name = this._params.group.group_name;

    this.type = 'DataCube2';
    this.isDataCube2 = true;
    this.isoSurface = null;
    this._display_mode = "hidden";
    this._selectedDataValues = [];
    this._timeSlice = 0;
    // transform before applying trans_mat specified by `g`
    // only useful for VolumeCube2
    this._transform = new Matrix4().set(1,0,0,0, 0,1,0,0, 0,0,1,0, 0,0,0,1);

    /**
     * historical issue:
     * threeBrain uses tkrRAS as world coordinate
     * Default: `this._transform`: model -> tkrRAS
     * Alternative: `this._transform`: scannerRAS -> tkrRAS
    **/
    const subjectData = this._canvas.shared_data.get( this.subject_code );
    this.tkrToScan = subjectData.matrices.tkrRAS_Scanner.clone();

    let transformSpaceFrom = g.trans_space_from || "model";
    if( Array.isArray(g.trans_mat) && g.trans_mat.length === 16 ) {
      this._transform.set(...g.trans_mat);
    } else {
      this._transform.set(1,0,0,0, 0,1,0,0, 0,0,1,0, 0,0,0,1);
    }

    let mesh;

    // Need to check if this is VolumeCube2
    if( g.isVolumeCube2 ) {
      const niftiData = g.imageObject ?? canvas.get_data("volume_data", g.name, g.group.group_name);
      if( niftiData.isNiftiImage ) {
        niftiData.trimToBoundingBox();
      }
      this.voxelData = niftiData.image;
      // width, height, depth of the model (not in world)
      this.modelShape = new Vector3().copy( niftiData.shape );
      this.model2vox = niftiData.model2vox;

      // Make sure to register the initial transform matrix (from IJK to RAS)
      // original g.trans_mat is nifti RAS to tkrRAS
      // this._transform = g.trans_mat * niftiData.model2RAS
      //   -> new transform from model center to tkrRAS

      if( transformSpaceFrom === "model" ) {
        // Ignore this comment
        // special:: this is MGH data and transform is embedded
        // if niftiData.model2tkrRAS && niftiData.model2tkrRAS.isMatrix4
        // this._transform.copy( niftiData.model2tkrRAS );

        // model -> scanner RAS -> tkr ras
        const ras2tkr = this.tkrToScan.clone().invert();
        this._transform.multiply( niftiData.model2RAS )
          .premultiply(ras2tkr);

      } else {
        // transformSpaceFrom is scannerRAS
        this._transform.multiply( niftiData.model2RAS );
      }
      this._originalData = niftiData;

    } else {
      // g.trans_mat is from model to tkrRAS
      this.voxelData = this._canvas.get_data('datacube_value_'+g.name, g.name, g.group.group_name);
      // width, height, depth of the model (not in world)
      this.modelShape = new Vector3().fromArray(
        this._canvas.get_data('datacube_dim_'+g.name, g.name, g.group.group_name)
      );
      this.model2vox = new Matrix4().setPosition(
        ( this.modelShape.x - 1.0 ) / 2.0,
        ( this.modelShape.y - 1.0 ) / 2.0,
        ( this.modelShape.z - 1.0 ) / 2.0
      )

      // (was `let minV = maxV = ...`: in the bundle's strict mode the undeclared
      // `maxV` threw, so no volume from R data -- such as a CT passed to
      // `brain$localize()` as a loaded image -- was ever created)
      let minV = this.voxelData[0], maxV = minV;
      this.voxelData.forEach((vd) => {
        if( minV > vd ) {
          minV = vd;
        } else if ( maxV < vd ){
          maxV = vd;
        }
      });

      this._originalData = {
        slope : 1,
        intercept : 0,
        dataMin : minV,
        dataMax : maxV,
      };
    }
    this.nVoxels = this.modelShape.x * this.modelShape.y * this.modelShape.z;
    // The color map might be specified separately
    if( g.color_map ) {
      this.lut = g.color_map;
    } else {
      if( g.color_format === "RedFormat" ) {
        this.lut = canvas.global_data('__global_data__.SurfaceColorLUT');
      } else {
        this.lut = canvas.global_data('__global_data__.VolumeColorLUT');
      }
    }
    this.lutMap = this.lut.map;
    this.lutMaxColorID = this.lut.mapMaxColorID;
    this.lutMinColorID = this.lut.mapMinColorID;
    this.lutAutoRescale = this.lut.colorIDAutoRescale === true;
    this.isDataContinuous = this.lut.mapDataType === "continuous";
    this.__dataLB = this.lutMinColorID;
    this.__dataUB = this.lutMaxColorID;

    // Generate 3D texture, to do so, we need to customize shaders
    if( g.color_format === "RedFormat" ) {
      this.colorFormat = RedFormat;
      this.nColorChannels = 1;
      this.voxelColor = new Uint8Array( this.nVoxels * 4 );
    } else {
      this.colorFormat = RGBAFormat;
      this.nColorChannels = 4;
      this.voxelColor = new Uint8Array( this.nVoxels * 4 );
    }

    // Change voxelData so all elements are integers (non-negative)
    if( this.isDataContinuous ) {
      // grayscale = ( slope x data + intercept - dataMin ) / (dataMax - dataMin) * 255; also
      // grayscale = ( data - this.__dataLB ) / ( this.__dataUB - this.__dataLB ) * 255

      this.__dataLB = ( this._originalData.dataMin - this._originalData.intercept ) / this._originalData.slope;
      this.__dataUB = ( this._originalData.dataMax - this._originalData.intercept ) / this._originalData.slope;

      this.__paletteLB = this.__dataLB;
      this.__paletteUB = this.__dataUB;

      this._selectedDataValues.length = 2;
      this._selectedDataValues[ 0 ] = this.__dataLB;
      this._selectedDataValues[ 1 ] = this.__dataUB;
    } else {

      this.voxelData.forEach((vd, ii) => {
        if( vd < this.lutMinColorID || vd > this.lutMaxColorID ) {
          this.voxelData[ ii ] = this.lutMinColorID;
        } else if( !Number.isInteger(vd) ) {
          this.voxelData[ ii ] =  Math.round( vd );
        }
      })
    }

    // Color texture - used to render colors
    this.colorTexture = new Data3DTexture(
      this.voxelColor, this.modelShape.x, this.modelShape.y, this.modelShape.z
    );

    this.colorTexture.minFilter = NearestFilter;
    this.colorTexture.magFilter = NearestFilter;
    this.colorTexture.format = this.colorFormat;
    this.colorTexture.type = UnsignedByteType;
    this.colorTexture.unpackAlignment = 1;

    this.colorTexture.needsUpdate = true;

    // Gradient texture - pre-computed normals for faster rendering
    this.gradientTexture = null;
    this.usePrecomputedGradients = true; // Can be disabled for debugging/low memory

    // const uniforms = UniformsUtils.clone( shader.uniforms );
    // this._uniforms = uniforms;
    // uniforms.map.value = data_texture;
    // uniforms.cmap.value = this.colorTexture;
    // uniforms.colorChannels.value = this.nColorChannels;
    // uniforms.alpha.value = -1.0;
    // uniforms.scale_inv.value.set(1 / this.modelShape.x, 1 / this.modelShape.y, 1 / this.modelShape.z);
    // uniforms.bounding.value = 0.5;

    // Material
    let material = new RayMarchingMaterial( {
      cmap          : this.colorTexture,
      gradientMap   : this.gradientTexture,
      cmapShape     : this.modelShape,
      colorChannels : this.nColorChannels,
      nColors       : this.nColorChannels > 1 ? 4 : 128
    });

    const geometry = new BoxGeometry(
      this.modelShape.x,
      this.modelShape.y,
      this.modelShape.z
    );

    mesh = new Mesh( geometry, material );
    mesh.name = 'mesh_datacube_' + g.name;

    mesh.position.fromArray( g.position );

    // The box above is drawn by `VolumePass` alone, into a target without
    // multisampling (see `core/VolumePass.js`). This mesh brings its pixels into
    // the main view: the same back faces, transform and render order, so it
    // covers and sorts the way the box used to. `set_display_mode()` keeps
    // their layers in step.
    this.compositeMesh = new Mesh( geometry, new VolumeCompositeMaterial({
      volumePass : canvas.volumePass
    }) );
    this.compositeMesh.name = 'mesh_datacube_composite_' + g.name;
    this.compositeMesh.renderOrder = CONSTANTS.RENDER_ORDER.DataCube2;
    this.compositeMesh.layers.set( CONSTANTS.LAYER_SYS_MAIN_CAMERA_8 );
    mesh.add( this.compositeMesh );

    this._mesh = mesh;
    this.object = mesh;

    // initialize voxelColor
    this.updatePalette();

    // Compute gradient texture asynchronously
    this._updateGradientTexture();

    // register listeners
    this._canvas.$el.addEventListener(
      "viewerApp.canvas.setVoxelRenderDistance",
      this._onSetVoxelRenderDistance );
  }

  disposeGPU () {
    super.disposeGPU();
    if( this.colorTexture ) {
      try {
        this.colorTexture.dispose();
      } catch ( e ) {}
    }
    // uploaded again, as `colorTexture` is, if the volume shows again
    if( this.gradientTexture ) {
      try {
        this.gradientTexture.dispose();
      } catch ( e ) {}
    }
  }

  dispose(){
    super.dispose();

    this._kdtree = null;
    // bump the generation so an in-flight worker build cannot resurrect it
    this._kdtreeGeneration = ( this._kdtreeGeneration ?? 0 ) + 1;

    try {
      this.object.removeFromParent();
    } catch (e) {}

    try {
      if( this.object ){
        this.object.material.dispose();
        this.object.geometry.dispose();
        // this._data_texture.dispose();
        this.colorTexture.dispose();
        this.colorTexture.image = null

        // this._map_data = undefined;
        // this.voxelData = undefined;
        // `registerToMap( ['atlases'] )` owns the `canvas.atlases` entry and removes it
        // on the dispose event, which `_dispose` fires before this hook -- on every
        // path, including a direct `inst._dispose()`. Do not delete it here.
      }
    } catch (e) {}

    try {
      if( this.gradientTexture ) {
        this.gradientTexture.dispose();
        this.gradientTexture = null;
      }
    } catch (e) {}

    try {
      if( this.isoSurface ) {
        this.isoSurface.removeFromParent();
        this.isoSurface.geometry.dispose();
        this.isoSurface.material.dispose();
      }
    } catch (e) {}

    // the geometry is the box's, and the textures belong to `VolumePass`
    try {
      if( this.compositeMesh ) {
        this.compositeMesh.removeFromParent();
        this.compositeMesh.material.dispose();
      }
    } catch (e) {}

    try {
      this._canvas.$el.removeEventListener(
        "viewerApp.canvas.setVoxelRenderDistance",
        this._onSetVoxelRenderDistance );
    } catch (e) {}
  }

  get_track_data( track_name, reset_material ){}

  finish_init(){
    // this.object

    const transformDisabled = this._params.disable_trans_mat;

    // temporarily disable transform matrix
    this._params.disable_trans_mat = true;

    // Finalize setups
    super.finish_init();

    // override transform
    this._params.disable_trans_mat = transformDisabled;
    this.object.userData.trans_mat = this._transform;

    if( !transformDisabled ) {

      this.object.applyMatrix4( this._transform );
      this.object.updateMatrixWorld();

    }

    // data cube 2 must have groups and group parent is scene
    // let gp = this.getGroupObject3D();
    // Move gp to global scene as its center is always 0,0,0
    // this._canvas.origin.remove( gp );
    // this._canvas.scene.add( gp );

    this.registerToMap( ['atlases'] );

  }

  setOpacity( opa ) {

    this.object.material.uniforms.alpha.value = opa;
    if( opa < 0 ){
      this.updatePalette();
      opa = 1;
    }
    if( this.isoSurface ) {
      this.isoSurface.material.opacity = opa;
      if( opa < 0.4 ) {
        this.isoSurface.material.depthWrite = false;
      } else {
        this.isoSurface.material.depthWrite = true;
      }
    }

  }

  updateTextureFilter() {
    let tryLinearFilter = false;
    if(
      this.isDataContinuous &&
      (
        this._display_mode === 'side camera' ||
        this._display_mode === 'anat. slices'
      )
    ) {

      const slicerState = this._canvas.get_state("sideCameraTrackMainCamera", "canonical");
      if( slicerState !== "column-row-slice" ) {
        tryLinearFilter = true;
      }
    }
    // the filter decides how shaders bind the texture, so the volume's shader
    // is rebuilt (the slices and surfaces check theirs)
    if( tryLinearFilter ) {

      if( this.colorTexture.magFilter !== LinearFilter ) {
        this.colorTexture.magFilter = LinearFilter;
        this.colorTexture.minFilter = LinearFilter;
        this.colorTexture.needsUpdate = true;
        this.object.material.needsUpdate = true;
      }

    } else {

      if( this.colorTexture.magFilter !== NearestFilter ) {
        this.colorTexture.magFilter = NearestFilter;
        this.colorTexture.minFilter = NearestFilter;
        this.colorTexture.needsUpdate = true;
        this.object.material.needsUpdate = true;
      }

    }
  }

  // Whether the main view shows the ray-marched volume: `VolumePass` draws the
  // box (its own layer) and the composite mesh brings it into the main view
  // (the main camera's layer)
  _showInMainView( show ) {
    if( show ) {
      this.object.layers.enable( CONSTANTS.LAYER_SYS_VOLUME_PASS_12 );
      this.compositeMesh.layers.enable( CONSTANTS.LAYER_SYS_MAIN_CAMERA_8 );
    } else {
      this.object.layers.disable( CONSTANTS.LAYER_SYS_VOLUME_PASS_12 );
      this.compositeMesh.layers.disable( CONSTANTS.LAYER_SYS_MAIN_CAMERA_8 );
    }
  }

  set_display_mode( mode ) {

    super.set_display_mode( mode );

    // no camera but `VolumePass`'s draws the box: not the side canvases, and
    // not the main camera, which shows the composite mesh instead
    this.object.layers.disable( CONSTANTS.LAYER_SYS_ALL_SIDE_CAMERAS_13 );
    this.object.layers.disable( CONSTANTS.LAYER_SYS_MAIN_CAMERA_8 );

    if( this.useISOSurface && this.isoSurface && !this.isoSurface.isInvalid ) {
      // show the isoSurface instead of the volume
      switch (mode) {
        case 'main camera':
          this.isoSurface.layers.enable( CONSTANTS.LAYER_SYS_MAIN_CAMERA_8 );
          this._showInMainView( false );
          break;
        case 'side camera':
        case 'anat. slices':
          this.isoSurface.layers.disable( CONSTANTS.LAYER_SYS_MAIN_CAMERA_8 );
          this._showInMainView( false );
          break;
        default:
          this.isoSurface.layers.enable( CONSTANTS.LAYER_SYS_MAIN_CAMERA_8 );
          this._showInMainView( false );
      }
    } else {
      if( this.isoSurface ) {
        this.isoSurface.layers.disable( CONSTANTS.LAYER_SYS_MAIN_CAMERA_8 );
      }

      switch (mode) {
        case 'main camera':
          this._showInMainView( true );
          break;
        case 'side camera':
        case 'anat. slices':
          this._showInMainView( false );
          break;
        default:
          this._showInMainView( true );
      }
    }

  }

  pre_render({ target = CONSTANTS.RENDER_CANVAS.main } = {}) {
    const displayMode = this._canvas.get_state("voxelDisplay", "hidden");
    this.useISOSurface = this._canvas.get_state( "voxelISOSurface", false );
    this.set_display_mode( displayMode );

    super.pre_render({ target : target });
    if( this.forceVisible === true ) {
      this.object.visible = true;
    } else if( this.forceVisible === false ){
      this.object.visible = false;
      return;
    }


    if( target === CONSTANTS.RENDER_CANVAS.side ) {

      this.object.visible = false;

      // this.object.material.depthWrite = false;
      // this.object.material.depthTest = false;
      // this.object.material.uniforms.dithering.value = 0.0;
    } else {
      this.object.material.depthWrite = true;
      this.object.material.depthTest = true;
      this.object.material.useDithering = this._dithering ?? true;

      // the main view shows this volume this frame: `VolumePass` draws it before
      // the main view's pass
      if( this.object.visible &&
          this.object.layers.isEnabled( CONSTANTS.LAYER_SYS_VOLUME_PASS_12 ) ) {
        this._canvas.volumePass.requested = true;
      }
    }

    this.updateTextureFilter();
  }

  getCrosshairValue({ x, y, z }) {
    let crosshairText = "";
    tmpMat4.copy( this.object.matrixWorld ).invert();
    tmpVec3.set( x, y, z ).applyMatrix4( tmpMat4 );
    tmpVec3.x += (this.modelShape.x -1) / 2;
    tmpVec3.y += (this.modelShape.y-1) / 2;
    tmpVec3.z += (this.modelShape.z-1) / 2;

    const idx = Math.floor(
      Math.round(tmpVec3.x) +
      this.modelShape.x * (
        Math.round(tmpVec3.y) + Math.round(tmpVec3.z) * this.modelShape.y
      )
    );

    if( idx >= 0 && idx < this.voxelData.length ) {
      const voxelValue = this.voxelData[ idx ];

      if( typeof voxelValue === "number" ) {
        if( this.lut.mapDataType === "discrete" ) {
          const cinfo = this.lut.map[ voxelValue ];
          if( typeof cinfo === "object" ) {
            crosshairText = `[${voxelValue}] ${cinfo.Label}`;
          } else {
            crosshairText = "";
          }
        } else {
          crosshairText = voxelValue.toFixed(1);
        }
      }
    }

    return crosshairText;

  }

  useColorLookupTable( lut, paletteName = "viridis" ) {

    // Make sure the colormap is compatible
    const wasContinuous = this.isDataContinuous;
    const material = this.object.material;

    if(
      lut && this.lut !== lut && lut.map && lut.mapDataType &&
      lut.mapMaxColorID !== undefined && lut.mapMinColorID !== undefined
    ) {
      const isDataContinuous = lut.mapDataType === "continuous";
      const nColors = isDataContinuous ? 256 : 1;
      this.lut = lut;
      this.lutMap = this.lut.map;
      this.lutMaxColorID = this.lut.mapMaxColorID;
      this.lutMinColorID = this.lut.mapMinColorID;
      this.lutAutoRescale = this.lut.colorIDAutoRescale === true;
      // this.__dataLB = this.lutMinColorID;
      // this.__dataUB = this.lutMaxColorID;
      this.isDataContinuous = this.lut.mapDataType === "continuous";

      if(wasContinuous === undefined || wasContinuous ^ this.isDataContinuous) {
        if( this.isDataContinuous ) {
          this.colorFormat = RedFormat;
          this.nColorChannels = 1;
        } else {
          this.colorFormat = RGBAFormat;
          this.nColorChannels = 4;
        }

        // A GPU texture keeps the format it was created with, so release it;
        // the next render creates one in the new format
        this.colorTexture.dispose();
        this.colorTexture.minFilter = NearestFilter;
        this.colorTexture.magFilter = NearestFilter;
        this.colorTexture.format = this.colorFormat;
        this.colorTexture.type = UnsignedByteType;
        this.colorTexture.unpackAlignment = 1;
        this.colorTexture.needsUpdate = true;

        material.uniforms.cmap.value = this.colorTexture;
        // rebuilds the shader for one or four channels
        material.colorChannels = this.nColorChannels;
        material.colorCount = nColors;
      }

      if( this.isDataContinuous ) {
        this.__dataLB = ( this._originalData.dataMin - this._originalData.intercept ) / this._originalData.slope;
        this.__dataUB = ( this._originalData.dataMax - this._originalData.intercept ) / this._originalData.slope;

        this._selectedDataValues.length = 2;
        this._selectedDataValues[ 0 ] = this.__dataLB;
        this._selectedDataValues[ 1 ] = this.__dataUB;
      } else {
        this._selectedDataValues.length = 0;
      }

      this.updatePalette();
    }

    material.changePalette( paletteName );

    this.dispatchEvent( {
      type: CONSTANTS.EVENTS.onDataCube2ColorUpdated,
      instanceName: this.name
    } );

    this._canvas.needsUpdate = true;
  }

}


function gen_datacube2(g, canvas){
  if( g && (g.isNiftiImage || g.isMGHImage) ) {
    if( g.isInvalid ) { return; }
    const subjectCode = canvas.get_state("target_subject");
    const fileName = g.fileName ?? "Custom";
    const name = `Atlas - ${ fileName } (${subjectCode})`;

    let colorFormat = g.colorFormat;
    if( !colorFormat ) {
      /**
       * determine the color format from fileName
       * If the file name contains:
       *   dseg, mask (BIDS)
       *   aparc, aseg (FreeSurfer)
       *   discrete (others)
       */
      if( fileName.match(/(dseg|mask|aseg|aparc|discrete|atlas|parcel)/gi) ) {
        colorFormat = "RGBAFormat";
      } else {
        colorFormat = "RedFormat";
      }
    }

    let colorMap = g.color_map;
    if( !colorMap ) {
      if( colorFormat === "RedFormat" ) {
        // Make sure the color rescales
        colorMap = {...canvas.global_data('__global_data__.SurfaceColorLUT')};
        colorMap.colorIDAutoRescale = true;
      } else {
        colorMap = canvas.global_data('__global_data__.VolumeColorLUT');
      }
    }

    g = {
      clickable: false,
      color_format: colorFormat,
      custom_info: "",
      disable_trans_mat: false,
      group: { group_name: `Atlas - Custom (${subjectCode})`, group_layer: 0, group_position: [0, 0, 0] },
      isDataCube2: true,
      isVolumeCube2: true,
      keyframes: [],
      layer: CONSTANTS.LAYER_SYS_MAIN_CAMERA_8,
      name: name,
      position: [0, 0, 0],
      render_order: 1,
      subject_code: subjectCode,
      threshold : 0.4,
      time_stamp: [],
      trans_mat : null,
      trans_space_from: "model",
      type: "datacube2",
      use_cache: false,
      value: null,
      color_map: colorMap,
      imageObject: g,
    }

    const inst = new DataCube2(g, canvas);
    // make sure subject array exists
    canvas.init_subject( inst.subject_code );
    inst.finish_init();
    return( inst );
  }

  return( new DataCube2(g, canvas) );
}

export { gen_datacube2 };

