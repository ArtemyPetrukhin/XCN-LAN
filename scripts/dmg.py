import os
work = os.environ["XCN_WORK"]
files = [os.path.join(work,"ХСН.app")]
symlinks = {"Applications":"/Applications"}
icon_locations = {"ХСН.app":(170,190), "Applications":(490,190)}
background = os.path.join(work,"background.png")
icon = os.path.join(work,"ХСН.app","Contents","Resources","XCN.icns")
window_rect = ((140,120),(660,390))
icon_size = 112
text_size = 14
format = "UDZO"
size = "90M"
