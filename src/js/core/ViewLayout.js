/**
 * Where the 3D view and the three slice panels go, for each view layout.
 *
 * `3dview` is the classic arrangement: the 3D view fills the viewer and the
 * slice panels float over its left edge. The other layouts tile the view
 * instead. The two-by-two layout splits it into four equal quarters, so its
 * slice panels take the viewer's shape (a side camera shows the 256 mm field
 * across a panel's shorter side, see `SideCanvas`), and its 3D quarter is tall
 * in a portrait viewer. The other tiled layouts keep square slice panels and a
 * landscape or square 3D panel, because a tall 3D canvas overflows its text
 * and lets the legend cover the objects; the one exception is the stacked
 * featured layout, where a full-height 3D panel is worth it (it is never
 * narrower than 2:3).
 *
 * Kept free of three.js so it can be checked in node.
 */

const VIEW_LAYOUTS = [
  "3dview",
  "2x2 (ITKSnap style)",
  "axial-focused",
  "coronal-focused",
  "sagittal-focused",
  "flat-layout",
];

// the order the small panels of a featured layout are stacked in
const SLICE_ORDER = [ "axial", "sagittal", "coronal" ];

// a slice panel's place; square unless a height is given
function cell( left, top, width, height = width ) {
  return { left: left, top: top, width: width, height: height };
}

function layout3D( width, height ) {
  return {
    mode   : "3dview",
    main   : { left: 0, top: 0, width: width, height: height },
    slices : null,
  };
}

// one row: axial, coronal, sagittal, then the 3D view in the leftover width
function layoutFlat( width, height ) {
  const s = Math.floor( Math.min( width / 4, height ) ),
        top = Math.floor( ( height - s ) / 2 );
  return {
    mode   : "flat-layout",
    main   : { left: 3 * s, top: top, width: width - 3 * s, height: s },
    slices : {
      axial    : cell( 0, top, s ),
      coronal  : cell( s, top, s ),
      sagittal : cell( 2 * s, top, s ),
    },
  };
}

// axial and sagittal on top, coronal below axial, the 3D view below sagittal,
// each in a quarter of the view
function layoutTwoByTwo( width, height ) {
  const w = Math.floor( width / 2 ),
        h = Math.floor( height / 2 );
  return {
    mode   : "2x2 (ITKSnap style)",
    main   : { left: w, top: h, width: width - w, height: height - h },
    slices : {
      axial    : cell( 0, 0, w, h ),
      sagittal : cell( w, 0, width - w, h ),
      coronal  : cell( 0, h, w, height - h ),
    },
  };
}

// One slice featured at twice the size of the other two, and the 3D view in
// the leftover width, at full height:
//   - at 5:2 or wider ("row"), the other two are stacked in the first column
//     and the featured one fills the height next to them;
//   - down to 4:3 ("stacked"), the other two sit side by side on top of the
//     featured one, which takes two thirds of the height;
//   - narrower than that there is no room left for the 3D view, and the
//     two-by-two layout is used instead.
function layoutFeatured( featured, width, height ) {
  const [ first, second ] = SLICE_ORDER.filter( ( type ) => type !== featured );
  if( 2 * width >= 5 * height ) {
    const n = Math.floor( height / 2 );
    return {
      mode   : `sliceview-${ featured }`,
      main   : { left: 3 * n, top: 0, width: width - 3 * n, height: height },
      slices : {
        [ first ]    : cell( 0, 0, n ),
        [ second ]   : cell( 0, n, n ),
        [ featured ] : cell( n, 0, 2 * n ),
      },
    };
  }
  if( 3 * width >= 4 * height ) {
    const s = Math.floor( height / 3 );
    return {
      mode   : `sliceview-${ featured }`,
      main   : { left: 2 * s, top: 0, width: width - 2 * s, height: height },
      slices : {
        [ first ]    : cell( 0, 0, s ),
        [ second ]   : cell( s, 0, s ),
        [ featured ] : cell( 0, s, 2 * s ),
      },
    };
  }
  return layoutTwoByTwo( width, height );
}

/**
 * @param {string} mode   one of `VIEW_LAYOUTS`; anything else is `3dview`
 * @param {number} width  width of the view area in CSS pixels
 * @param {number} height height of the view area in CSS pixels
 * @returns {{ mode: string, view: { width: number, height: number },
 *   main: { left: number, top: number, width: number, height: number },
 *   slices: null | Object<string, { left: number, top: number, width: number, height: number }> }}
 *   `mode` is the layout actually used: a featured layout narrower than 4:3
 *   falls back to `2x2 (ITKSnap style)`. `slices` is `null` in `3dview`, where
 *   the panels keep their floating positions. `view` is the size the layout
 *   was computed for.
 */
function computeViewLayout( mode, width, height ) {
  width = Math.floor( width );
  height = Math.floor( height );
  let layout;
  switch ( mode ) {
    case "flat-layout":
      layout = layoutFlat( width, height );
      break;
    case "axial-focused":
      layout = layoutFeatured( "axial", width, height );
      break;
    case "coronal-focused":
      layout = layoutFeatured( "coronal", width, height );
      break;
    case "sagittal-focused":
      layout = layoutFeatured( "sagittal", width, height );
      break;
    case "2x2 (ITKSnap style)":
      layout = layoutTwoByTwo( width, height );
      break;
    default:
      layout = layout3D( width, height );
  }
  layout.view = { width: width, height: height };
  return layout;
}

export { VIEW_LAYOUTS, computeViewLayout };
