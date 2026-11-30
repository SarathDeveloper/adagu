import { localImageSrc } from '../print/mapShopDisplay'
import { shopInitials } from './shopInitials'

const ICON_SIZE = 64

type WindowIcon = { rgba: Uint8Array; width: number; height: number }

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image()
    image.onload = () => resolve(image)
    image.onerror = () => reject(new Error('Logo could not be loaded'))
    image.src = src
  })
}

function brandColour(): string {
  const value = getComputedStyle(document.documentElement).getPropertyValue('--brand').trim()
  return value || '#7c3aed'
}

/** The shop logo fitted into a square, or its initials on the brand colour. */
async function drawWindowIcon(shopName: string, logoImagePath: string): Promise<WindowIcon | null> {
  const canvas = document.createElement('canvas')
  canvas.width = ICON_SIZE
  canvas.height = ICON_SIZE
  const context = canvas.getContext('2d')
  if (!context) return null

  const logoSrc = logoImagePath ? localImageSrc(logoImagePath, '') : ''
  let drewLogo = false
  if (logoSrc) {
    try {
      const image = await loadImage(logoSrc)
      const scale = Math.min(ICON_SIZE / image.naturalWidth, ICON_SIZE / image.naturalHeight)
      const width = image.naturalWidth * scale
      const height = image.naturalHeight * scale
      context.imageSmoothingQuality = 'high'
      context.drawImage(image, (ICON_SIZE - width) / 2, (ICON_SIZE - height) / 2, width, height)
      drewLogo = true
    } catch {
      // Fall back to the initials below.
    }
  }
  if (!drewLogo) {
    context.fillStyle = brandColour()
    context.beginPath()
    context.roundRect(0, 0, ICON_SIZE, ICON_SIZE, 14)
    context.fill()
    context.fillStyle = '#ffffff'
    context.font = `700 ${ICON_SIZE * 0.42}px "Segoe UI", system-ui, sans-serif`
    context.textAlign = 'center'
    context.textBaseline = 'middle'
    context.fillText(shopInitials(shopName), ICON_SIZE / 2, ICON_SIZE / 2 + 2)
  }
  const pixels = context.getImageData(0, 0, ICON_SIZE, ICON_SIZE).data
  return { rgba: new Uint8Array(pixels.buffer.slice(0)), width: ICON_SIZE, height: ICON_SIZE }
}

/**
 * In the desktop app, show the shop's own name and logo (or initials) on the
 * title bar and taskbar. Does nothing in a browser.
 */
export async function applyDesktopWindowBranding(shopName: string, logoImagePath: string): Promise<void> {
  const setBranding = window.desktopAPI?.setWindowBranding
  if (!setBranding) return
  try {
    const icon = await drawWindowIcon(shopName, logoImagePath)
    await setBranding(shopName.trim(), icon)
  } catch {
    // Branding the window is cosmetic; never let it break the app.
  }
}
