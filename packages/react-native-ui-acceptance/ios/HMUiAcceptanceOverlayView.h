#import <UIKit/UIKit.h>

/** Use the same window scale for overlay, screenshot and node geometry. */
static inline CGFloat HMWindowScale(UIWindow *window) {
  UIScreen *screen = window.screen ?: window.windowScene.screen;
  CGFloat scale = screen.scale;
  return scale > 0 ? scale : 1.0;
}

@interface HMUiAcceptanceOverlayView : UIView
@property(nonatomic, copy) NSArray<NSDictionary *> *nodes;
@property(nonatomic, assign) BOOL showLabels;
@end
