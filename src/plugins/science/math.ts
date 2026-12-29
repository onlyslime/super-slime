// Keep the dynamic import small. Real-valued statistics use the numeric entry point.
// The full entry point is needed only for unit conversion.
export { mean, median, min, max, std, sum, quantileSeq } from 'mathjs/number'
export { unit } from 'mathjs'
