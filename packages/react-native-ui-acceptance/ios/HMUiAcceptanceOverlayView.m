#import "HMUiAcceptanceOverlayView.h"

@implementation HMUiAcceptanceOverlayView

- (instancetype)initWithFrame:(CGRect)frame {
  self = [super initWithFrame:frame];
  if (self) {
    self.backgroundColor = UIColor.clearColor;
    self.opaque = NO;
    self.userInteractionEnabled = NO;
    self.nodes = @[];
  }
  return self;
}

- (void)setNodes:(NSArray<NSDictionary *> *)nodes {
  _nodes = [nodes copy];
  [self setNeedsDisplay];
}

- (void)drawRect:(CGRect)rect {
  (void)rect;
  // 线宽要除以屏幕倍数才能画出**一物理像素**的细线（1pt 在 3x 屏上是 3px，看着像粗线）。
  // 浮层已从父视图摘下来但还留着一次绘制时 window 为 nil，此时退回 traitCollection；
  // `UIScreen.mainScreen` 在 iOS 26 起被标记弃用，不再用它。
  CGFloat scale = self.window != nil ? HMWindowScale(self.window) : self.traitCollection.displayScale;
  if (!(scale > 0)) {
    scale = 1.0;
  }
  CGContextRef context = UIGraphicsGetCurrentContext();
  CGContextSetLineWidth(context, 1.0 / scale);
  for (NSDictionary *node in self.nodes) {
    NSInteger depth = [node[@"depth"] integerValue];
    CGFloat hue = (CGFloat)((depth * 37) % 360) / 360.0;
    UIColor *color = [UIColor colorWithHue:hue saturation:0.85 brightness:0.95 alpha:0.75];
    CGContextSetStrokeColorWithColor(context, color.CGColor);
    CGRect nodeRect = CGRectMake(
      [node[@"x"] doubleValue],
      [node[@"y"] doubleValue],
      [node[@"width"] doubleValue],
      [node[@"height"] doubleValue]
    );
    CGContextStrokeRect(context, nodeRect);

    if (self.showLabels && CGRectGetWidth(nodeRect) > 16 && CGRectGetHeight(nodeRect) > 12) {
      NSString *className = node[@"className"];
      NSString *label = [NSString stringWithFormat:@"%@ %.0fx%.0f", className.lastPathComponent,
                                                   CGRectGetWidth(nodeRect), CGRectGetHeight(nodeRect)];
      NSDictionary *attributes = @{
        NSFontAttributeName: [UIFont systemFontOfSize:9],
        NSForegroundColorAttributeName: UIColor.blackColor,
      };
      [label drawAtPoint:CGPointMake(CGRectGetMinX(nodeRect) + 2, CGRectGetMinY(nodeRect) + 10)
          withAttributes:attributes];
    }
  }
}

@end
