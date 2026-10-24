"""Exercise the production stock/WCS validator with actual Windows units."""
import ast
import math
from pathlib import Path
from types import SimpleNamespace as S

source=Path(__file__).resolve().parents[1]/'fusion/BeanCAM/BeanCAM.py'
tree=ast.parse(source.read_text())
function=next(n for n in tree.body if isinstance(n,ast.FunctionDef) and n.name=='validate_stock_coordinates')
scope={'math':math}
exec(compile(ast.Module(body=[function],type_ignores=[]),str(source),'exec'),scope)
validate=scope['validate_stock_coordinates']

def point(x,y,z): return S(x=x,y=y,z=z)
def check(t,matrix=None,bounds=None):
    stock=dict(w=610,h=610,t=t)
    matrix=matrix if matrix is not None else [1,0,0,0,0,1,0,0,0,0,1,t,0,0,0,1]
    body=S(boundingBox=bounds or S(minPoint=point(0,0,0),maxPoint=point(61,61,t/10)))
    validate(S(workCoordinateSystem=S(asArray=lambda:matrix)),stock,body)

for thickness in (3.1750000000000114,4,5,5.588,6): check(thickness)
for index,value in ((3,2),(7,2),(11,.3175),(11,31.75),(11,float('nan')),(11,float('inf')),(0,-1),(1,.01)):
    matrix=[1,0,0,0,0,1,0,0,0,0,1,3.175,0,0,0,1]
    matrix[index]=value
    try: check(3.175,matrix)
    except RuntimeError: pass
    else: raise AssertionError('Invalid WCS accepted: '+str(matrix))
for matrix in ([],[1]*15):
    try: check(3.175,matrix)
    except RuntimeError: pass
    else: raise AssertionError('Incomplete WCS accepted')
try: check(3.175,bounds=S(minPoint=point(0,0,0),maxPoint=point(61,61,3.175)))
except RuntimeError: pass
else: raise AssertionError('Stock scaled by ten accepted')
print('PASS: cm stock bounds, mm CAM WCS, Windows regression; reject incorrect origins, rotations, invalid matrices and scaled stock.')
