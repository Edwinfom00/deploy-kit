import type { ImageReference } from "@/modules/providers/@types"
import { DOCKER_IMAGE_TAG_SEPARATOR } from "@/modules/providers/constants/dokploy"

export function formatImage(image: ImageReference): string {
  return `${image.registry}/${image.repository}${DOCKER_IMAGE_TAG_SEPARATOR}${image.tag}`
}

export function toImageReference(image: ImageReference): ImageReference {
  return { registry: image.registry, repository: image.repository, tag: image.tag }
}
