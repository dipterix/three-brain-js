// what a piece and a skipped word cost: a piece outweighs any number of skipped
// words, and a skipped word outweighs any start position
const PIECE = 1e6;
const SKIP = 1e3;

/**
 * How closely a typed query matches a text, the way people abbreviate: the
 * query is cut into pieces, each piece is the start of a word of the text, and
 * the pieces come in the order of the words. For "Voxel Color", "vox", "vc",
 * "vcolor" and "vox col" match; "oxel" and "cv" do not.
 *
 * Words are split at spaces and punctuation, where lower case turns to upper
 * case ("tkrRAS" is "tkr" and "RAS") and between letters and digits ("MNI305"
 * is "MNI" and "305"). Case is ignored. The query is split into terms at spaces
 * and punctuation; every term must match, in any order. Words may be skipped
 * between the pieces of a term; with `adjacent`, the pieces of a term must start
 * neighboring words, which keeps a short query from matching a long text by
 * chance ("see through" or "seethrough" still match "see-through").
 *
 * @param {string} query what was typed
 * @param {string} text the text to search, such as a control name
 * @param {{ adjacent?: boolean }} [options]
 * @returns {number|null} null when the query does not match; otherwise a cost,
 *   lower being a closer match: fewer pieces first, then fewer skipped words,
 *   then an earlier first word. The costs of the terms add up.
 *
 * @example
 * matchWordStarts( "vc", "Voxel Color" );          // 2000000
 * matchWordStarts( "vc", "Voxel Display Color" );  // 2001000, a skipped word
 * matchWordStarts( "oxel", "Voxel Color" );        // null
 */
function matchWordStarts( query, text, { adjacent = false } = {} ) {
  const terms = String( query ?? "" ).toLowerCase().match( /[a-z0-9]+/g );
  const words = ( String( text ?? "" ).match( /[A-Z]+(?![a-z])|[A-Z]?[a-z]+|[0-9]+/g ) ?? [] )
    .map( word => word.toLowerCase() );
  if( !terms || !words.length ) { return null; }

  let total = 0;
  for( const term of terms ) {
    // the least cost of matching `term` from position `i` on, with pieces that
    // start word `w` or a later one, memoized by ( i, w ). The first piece
    // (i = 0) may start at any word and counts where it starts; a later piece
    // counts the words it skips, and with `adjacent` may skip none
    const memo = new Map();
    const rest = ( i, w ) => {
      if( i === term.length ) { return 0; }
      const key = i * ( words.length + 1 ) + w;
      if( memo.has( key ) ) { return memo.get( key ); }
      let best = Infinity;
      const last = adjacent && i > 0 ? Math.min( w, words.length - 1 ) : words.length - 1;
      for( let k = w; k <= last; k++ ) {
        const word = words[ k ];
        let n = 0;
        while( n < word.length && i + n < term.length && word[ n ] === term[ i + n ] ) { n++; }
        // every piece this word can start, the shorter ones too ("aab" in
        // "aa ab" needs "a" from "aa")
        for( ; n > 0; n-- ) {
          const after = rest( i + n, k + 1 );
          if( after < Infinity ) {
            best = Math.min( best, PIECE + ( i === 0 ? k : ( k - w ) * SKIP ) + after );
          }
        }
      }
      memo.set( key, best );
      return best;
    };
    const cost = rest( 0, 0 );
    if( cost === Infinity ) { return null; }
    total += cost;
  }
  return total;
}

export { matchWordStarts };
