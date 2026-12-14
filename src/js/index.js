/**
 * @Author: Zhengjia Wang
 * Adapter of model (threejs_scene) and viewer (htmlwidgets)
 */

// External libraries
// the WebGPU build: three's core plus `WebGPURenderer`, node materials and TSL,
// without the WebGL renderer (`ExternLibs.THREE`, `window.THREE` in the widget)
import * as THREE from 'three/webgpu';
import WebGL from 'three/addons/capabilities/WebGL.js'
// not three's `capabilities/WebGPU.js`, whose top-level `await` would make the
// bundle's export a Promise
import { WebGPU } from './utils/WebGPUCapability.js';
import { Lut, ColorMapKeywords, addToColorMapKeywords } from './core/CustomLut.js'
import { NamedLut } from './core/NamedLut.js'
import * as download from 'downloadjs';
import { json2csv } from 'json-2-csv';
import jsPDF from 'jspdf';
import ClipboardJS from 'clipboard';
import nifti from 'nifti-reader-js';
import gifti from 'gifti-reader-js';
import { svd, registerRigidPoints } from './Math/svd.js';
import QrCodeWithLogo from "qrcode-with-logos";

// Viewer class
import { CONSTANTS } from './core/constants.js';
import { SHARED_SETTINGS } from './core/SharedSettings.js';
import { ViewerWrapper } from './core/ViewerWrapper.js';
import { ViewerApp } from './core/ViewerApp.js';
import { StorageCache } from './core/StorageCache.js';
import { GeometryFactory } from './core/GeometryFactory.js';
import { getThreeBrainInstance } from './geometry/abstract.js';
import { ViewerAppPlugin, BookmarkPlugin, Plugins } from './core/ViewerAppPlugin.js';
import { ControllerBookmarkPlugin } from './plugins/ControllerBookmarkPlugin.js';

// Formats
import { MGHImage } from './formats/MGHImage.js';
import { NiftiImage } from './formats/NIfTIImage.js';
import { FreeSurferMesh } from './formats/FreeSurferMesh.js';
import { FreeSurferNodeValues } from './formats/FreeSurferNodeValues.js';
import { TrkTract } from './formats/TrkTract.js';
import { TTTract } from './formats/TTTract.js';
import { debugManager, loaderClasses, resolveURL, Cache } from './core/DataLoaders.js';

import { GLTFExporter } from 'three/examples/jsm/exporters/GLTFExporter.js';
import { exportScene } from './formats/exportScene.js'

import { workerPool } from './core/Workers.js';

// Addons
import { RShinyDriver } from './drivers/RShinyDriver.js';
import { WebSocketDriver } from './drivers/WebSocketDriver.js';
import { DemoBackground } from './ext/DynamicBackground.js';
import { renderMatCapToCanvas, createMatCapTexture, MatCapPresets } from './utils/createMatCapTexture.js';
import css from '../css/dipterix.css';


/*
const threeBrainJS = {
  ViewerApp           : ViewerApp,
  ViewerWrapper       : ViewerWrapper,
  StorageCache        : StorageCache,
  constants           : CONSTANTS,
  utils : {
    THREE             : THREE,
    WebGL             : WebGL,
    json2csv          : json2csv,
    download          : download,
    ClipboardJS       : ClipboardJS
  }
}
*/

const Constants = CONSTANTS;
const SharedSettings = SHARED_SETTINGS;
const ExternLibs = {
  THREE             : THREE,
  WebGL             : WebGL,
  WebGPU            : WebGPU,
  ColorMap          : {
    Lut : Lut, NamedLut : NamedLut,
    ColorMapKeywords : ColorMapKeywords,
    addToColorMapKeywords : addToColorMapKeywords,
  },
  json2csv          : json2csv,
  jsPDF             : jsPDF,
  downloadjs        : download,
  ClipboardJS       : ClipboardJS,
  nifti             : nifti,
  gifti             : gifti,
  QRCode            : QrCodeWithLogo,
  registration      : { svd : svd, registerRigidPoints : registerRigidPoints },
  DemoBackground    : DemoBackground,
};

const DevTools = {
  getThreeBrainInstance : getThreeBrainInstance,
  renderMatCapToCanvas  : renderMatCapToCanvas,
  createMatCapTexture   : createMatCapTexture, 
  MatCapPresets         : MatCapPresets,
};

const Drivers = {
  Shiny     : RShinyDriver,
  WebSocket : WebSocketDriver,
};

const Importers = {
  FreeSurferMesh        : FreeSurferMesh,
  FreeSurferNodeValues  : FreeSurferNodeValues,
  MGHImage              : MGHImage,
  NiftiImage            : NiftiImage,
  TrkTract              : TrkTract,
  debugManager          : debugManager,
  loaderClasses         : loaderClasses,
  resolveURL            : resolveURL,
  Cache                 : Cache,
};

const Exporters = {
  GLTFExporter          : GLTFExporter,
  exportScene           : exportScene,
}

const Workers = workerPool;

// The plugin classes a bookmark script can find by name, and the ones to extend
// for a plugin of your own (see `BookmarkPlugin`). Frozen, so that a class of
// your own is never mistaken for one every page has.
Object.freeze( Object.assign( Plugins, {
  ViewerAppPlugin, BookmarkPlugin, ControllerBookmarkPlugin,
}));

// Which build is running: the `package.json` version and when webpack built
// this bundle (both are filled in by webpack.config.js)
const VERSIONS = {
  version   : __THREEBRAIN_VERSION__,
  buildTime : __THREEBRAIN_BUILD_TIME__,
};

export { 
  ViewerApp, ViewerWrapper, StorageCache, Importers, Exporters, Constants, 
  SharedSettings, Drivers, ExternLibs, Workers, GeometryFactory, DevTools,
  Plugins, VERSIONS
};
