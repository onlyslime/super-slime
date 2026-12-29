// Only expose the two upstream algorithms that the tool actually uses.
// A dynamic import of the whole package also bundles its patch and merge APIs.
export {diffChars,diffLines} from 'diff'
