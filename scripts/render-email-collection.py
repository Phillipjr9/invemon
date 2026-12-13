"""Render the cohesive Invenmon email illustration collection as static PNGs.
Requires Pillow. Artwork uses layered translucent glass surfaces, soft ambient light,
and clean line icons; exported PNGs work in restrictive email clients.
"""
from pathlib import Path
from PIL import Image, ImageDraw, ImageFilter
import math

ROOT=Path(__file__).resolve().parent.parent/'public/assets/email'
ROOT.mkdir(parents=True,exist_ok=True)
W,H=1120,520
INK=(25,70,55); MINT=(116,158,125); PALE=(236,243,226); GOLD=(215,186,124)

def rounded(draw,box,radius,fill,outline=None,width=1):
 draw.rounded_rectangle(box,radius=radius,fill=fill,outline=outline,width=width)
def line(draw,points,fill=INK,width=6):
 draw.line(points,fill=fill,width=width,joint='curve')
def make_canvas(seed):
 im=Image.new('RGB',(W,H),(239,243,232))
 # Gentle radial atmosphere behind the glass objects.
 glow=Image.new('RGBA',(W,H),(0,0,0,0)); gd=ImageDraw.Draw(glow)
 gd.ellipse((300+seed*13,55,810+seed*13,520),fill=(112,158,120,75))
 gd.ellipse((460,110,700,440),fill=(255,255,255,110))
 glow=glow.filter(ImageFilter.GaussianBlur(100)); im=Image.alpha_composite(im.convert('RGBA'),glow)
 d=ImageDraw.Draw(im,'RGBA')
 # Faint orbit and small light points unify all eight illustrations.
 d.arc((280,45,840,505),198,342,fill=(87,132,96,78),width=2)
 for x,y,r in [(324,155,4),(790,316,5),(738,91,3),(381,387,3)]:d.ellipse((x-r,y-r,x+r,y+r),fill=(210,184,128,185))
 return im

def glass(im,box,r=26,tint=(255,255,255,118),edge=(255,255,255,225),shadow=True):
 x0,y0,x1,y1=box
 if shadow:
  layer=Image.new('RGBA',(W,H),(0,0,0,0));sd=ImageDraw.Draw(layer)
  sd.rounded_rectangle((x0+4,y0+16,x1+4,y1+16),radius=r,fill=(21,57,43,55))
  im.alpha_composite(layer.filter(ImageFilter.GaussianBlur(20)))
 d=ImageDraw.Draw(im,'RGBA')
 d.rounded_rectangle(box,radius=r,fill=tint,outline=edge,width=2)
 # Refracted highlight along the upper edge; short to avoid a hard beveled look.
 d.arc((x0+5,y0+5,x1-5,y1-5),190,278,fill=(255,255,255,195),width=3)
 d.line((x0+r,y0+3,x1-r,y0+3),fill=(255,255,255,145),width=2)

def icon_shield(d,cx,cy,scale=1):
 p=[(cx,cy-80*scale),(cx+64*scale,cy-55*scale),(cx+59*scale,cy+9*scale),(cx+42*scale,cy+43*scale),(cx,cy+70*scale),(cx-42*scale,cy+43*scale),(cx-59*scale,cy+9*scale),(cx-64*scale,cy-55*scale),(cx,cy-80*scale)]
 d.line(p,fill=(35,91,64,245),width=max(4,int(7*scale)),joint='curve')
 d.line([(cx-28*scale,cy),(cx-7*scale,cy+21*scale),(cx+34*scale,cy-25*scale)],fill=GOLD+(255,),width=max(4,int(8*scale)),joint='curve')

def render(kind,index):
 im=make_canvas(index);d=ImageDraw.Draw(im,'RGBA')
 # Shared glass pedestal, softly lit rather than a hard 3D base.
 d.ellipse((354,405,766,467),fill=(255,255,255,95),outline=(255,255,255,145),width=2)
 d.ellipse((387,419,733,454),fill=(105,146,109,35))
 if kind in ('sign_in','verify'):
  glass(im,(394,72,726,415),44,(255,255,255,82));d=ImageDraw.Draw(im,'RGBA')
  if kind=='sign_in':
   d.ellipse((492,131,628,267),fill=(103,151,110,72),outline=(255,255,255,210),width=3)
   d.ellipse((516,155,604,243),fill=(241,246,231,220));d.ellipse((547,175,575,203),fill=(50,94,67,255));d.rounded_rectangle((534,205,588,229),radius=16,fill=(50,94,67,255))
   icon_shield(d,560,325,.72)
  else:
   # floating verification mail card + check badge
   glass(im,(429,134,691,330),25,(249,251,243,165),shadow=False)
   d.rounded_rectangle((461,165,659,302),radius=15,outline=(45,95,67,220),width=6)
   d.line([(466,174),(560,245),(654,174)],fill=(45,95,67,220),width=6)
   d.ellipse((594,269,698,373),fill=(232,243,225,238),outline=(255,255,255,255),width=4);icon_shield(d,646,321,.42)
 elif kind in ('password_changed','reset'):
  glass(im,(392,85,728,415),44,(255,255,255,86));d=ImageDraw.Draw(im,'RGBA')
  d.arc((470,131,650,300),180,360,fill=(42,94,66,240),width=19)
  d.arc((484,147,636,289),180,360,fill=(221,194,139,225),width=8)
  d.rounded_rectangle((456,219,664,368),radius=28,fill=(42,94,66,235),outline=(255,255,255,210),width=3)
  d.ellipse((542,260,578,296),fill=(245,240,219,255));d.rounded_rectangle((551,286,569,331),radius=8,fill=(245,240,219,255))
  if kind=='password_changed':d.ellipse((615,302,711,398),fill=(241,246,232,240),outline=(255,255,255,255),width=4);line(d,[(642,350),(661,368),(691,332)],GOLD+(255,),8)
  else:d.line([(631,326),(677,372),(708,340)],fill=GOLD+(255,),width=9);d.ellipse((620,312,646,338),fill=GOLD+(255,))
 elif kind=='support_received':
  glass(im,(345,105,775,383),46,(255,255,255,80));d=ImageDraw.Draw(im,'RGBA')
  glass(im,(390,152,638,296),30,(39,91,65,226),shadow=False)
  d.polygon([(438,289),(420,331),(483,294)],fill=(39,91,65,226))
  for x in (451,506,561):d.ellipse((x,212,x+15,227),fill=(239,225,185,245))
  glass(im,(536,260,725,365),25,(250,251,245,201),shadow=False)
  d.line((566,292,692,292),fill=(73,119,82,195),width=6);d.line((566,322,661,322),fill=(73,119,82,135),width=6)
 elif kind=='workspace_saved':
  glass(im,(355,79,765,397),38,(255,255,255,88));d=ImageDraw.Draw(im,'RGBA')
  glass(im,(406,128,714,328),24,(244,248,238,210),shadow=False)
  d.line((439,286,681,286),fill=(56,100,69,125),width=3);d.line((439,160,439,286),fill=(56,100,69,125),width=3)
  for x,h,col in [(469,52,(136,174,130,210)),(520,83,(65,121,79,220)),(571,104,(185,197,137,220)),(622,133,(44,93,65,235))]:
   d.rounded_rectangle((x,286-h,x+28,286),radius=9,fill=col,outline=(255,255,255,180),width=2)
  line(d,[(465,239),(523,216),(572,222),(644,172)],GOLD+(245,),5)
  d.ellipse((629,157,659,187),fill=(255,255,255,230),outline=GOLD+(230,),width=3)
 elif kind=='welcome':
  glass(im,(380,98,740,390),42,(255,255,255,92));d=ImageDraw.Draw(im,'RGBA')
  glass(im,(435,137,685,313),24,(252,252,247,220),shadow=False)
  d.rounded_rectangle((468,168,651,179),radius=5,fill=(99,138,92,115));d.rounded_rectangle((468,193,616,202),radius=4,fill=(99,138,92,75));d.rounded_rectangle((468,215,630,224),radius=4,fill=(99,138,92,75))
  d.polygon([(400,249),(560,347),(720,249),(720,354),(400,354)],fill=(35,92,63,223))
  d.polygon([(400,249),(560,319),(720,249),(560,365)],fill=(76,131,88,217),outline=(255,255,255,185))
  d.ellipse((535,292,585,342),fill=(222,194,137,245),outline=(255,255,255,205),width=3)
 elif kind=='preview':
  glass(im,(382,78,738,405),46,(255,255,255,84));d=ImageDraw.Draw(im,'RGBA')
  d.rounded_rectangle((440,189,680,365),radius=24,fill=(48,104,72,230),outline=(255,255,255,230),width=3)
  d.polygon([(420,181),(560,116),(700,181),(560,244)],fill=(92,145,98,238),outline=(255,255,255,230))
  d.polygon([(542,170),(578,170),(578,365),(542,365)],fill=(226,201,150,245))
  d.polygon([(442,190),(542,233),(542,251),(442,207)],fill=(238,220,176,238));d.polygon([(578,233),(678,190),(678,207),(578,251)],fill=(238,220,176,238))
  d.ellipse((529,219,591,281),fill=(239,223,181,255),outline=(255,255,255,235),width=3)
 # Small, restrained sparkles give the collection a glassmorphic light language.
 d=ImageDraw.Draw(im,'RGBA')
 for x,y,r in [(343,115,5),(778,183,4),(725,99,3)]:
  d.ellipse((x-r,y-r,x+r,y+r),fill=(255,255,255,225));d.line((x-r*2,y,x+r*2,y),fill=(219,194,143,180),width=2)
 return im.convert('RGB')

for i,kind in enumerate(['welcome','sign_in','password_changed','support_received','workspace_saved','preview','verify','reset']):
 render(kind,i).save(ROOT/f'{kind}.png',optimize=True)
# Header mark: keep the familiar Invenmon silhouette, now rendered with a restrained
# frosted-glass treatment so it remains recognizable at small email-header sizes.
icon=Image.new('RGBA',(256,256),(238,243,229,255));d=ImageDraw.Draw(icon,'RGBA')
# Soft glass tile, generous breathing room.
d.rounded_rectangle((22,22,234,234),radius=48,fill=(248,250,242,255),outline=(255,255,255,255),width=4)
d.polygon([(54,179),(54,91),(92,114),(92,59),(145,91),(145,39),(205,74),(205,179),(145,213)],fill=(25,70,55,255))
d.polygon([(92,114),(145,145),(145,91),(92,59)],fill=(58,112,75,245))
d.line([(92,114),(145,145),(145,91)],fill=(226,239,222,255),width=7)
d.line([(145,145),(145,213)],fill=(226,239,222,255),width=7)
icon.resize((128,128),Image.Resampling.LANCZOS).convert('RGB').save(ROOT/'invenmon-icon.png',optimize=True)
print('Rendered eight glassmorphism email illustrations and the Invenmon email mark.')
