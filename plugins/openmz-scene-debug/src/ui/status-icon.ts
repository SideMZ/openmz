export type StatusIcon = 'tile' | 'locked';

export function drawStatusIcon(bitmap: Bitmap, icon: StatusIcon, x: number, y: number): void {
  const context = bitmap.context;
  context.save();
  context.translate(x, y);
  context.strokeStyle = '#e2f4fc';
  context.lineWidth = 1.5;
  context.lineCap = 'round';
  context.lineJoin = 'round';
  context.beginPath();
  switch (icon) {
    case 'tile':
      context.rect(4, 4, 8, 8);
      context.moveTo(8, 2);
      context.lineTo(8, 5);
      context.moveTo(8, 11);
      context.lineTo(8, 14);
      context.moveTo(2, 8);
      context.lineTo(5, 8);
      context.moveTo(11, 8);
      context.lineTo(14, 8);
      break;
    case 'locked':
      context.rect(3, 7, 10, 7);
      context.moveTo(5, 7);
      context.lineTo(5, 5);
      context.arc(8, 5, 3, Math.PI, 0);
      context.lineTo(11, 7);
      context.moveTo(8, 10);
      context.lineTo(8, 11);
      break;
  }
  context.stroke();
  context.restore();
  bitmap.textureSource.update();
}
