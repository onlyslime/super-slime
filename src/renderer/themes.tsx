import type {Settings} from '../shared/types.js'

export const scenes = [
  ['classic','咖褐'],
  ['ink','墨黑']
] as const
export function Scene({name}:{name:Settings['scene']}) {
  return <span className={'flight '+name} aria-hidden="true"><img src="./logo.svg" alt=""/></span>
}
