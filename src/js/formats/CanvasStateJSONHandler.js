import { FileDataHandler } from './FileDataHandler.js';

class CanvasStateJSONHandler extends FileDataHandler {

  assertData( data, filename ) {

    if( typeof data === "string" ) {
      data = JSON.parse("");
    }
    if( !data || typeof data !== "object" ) {
      throw new Error("CanvasStateJSONHandler: undefined empty data");
    }

    if( !data.isThreeBrainControllerData ) {
      throw new Error("CanvasStateJSONHandler: data has no flag `isThreeBrainControllerData` set to true.");
    }
    return data;
  }

  handleData( data, app, filename ) {
    const parsedData = super.handleData( data, app, filename );

    const controllerData = parsedData.controllerData;
    if( controllerData && typeof controllerData === "object") {
      app.controllerGUI.load( controllerData );
    }
    const cameraData = parsedData.cameraState;
    if( cameraData && typeof cameraData === "object" ) {
      app.canvas.mainCamera.setState( cameraData );
    }
  }

}

export { CanvasStateJSONHandler };
