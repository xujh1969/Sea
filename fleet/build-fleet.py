import bpy, math, random
from pathlib import Path
from mathutils import Vector, Quaternion
from math import sin, cos, pi

OUT=Path(__file__).resolve().parent
ASSETS=OUT.parent / "assets" / "fleet"
ASSETS.mkdir(parents=True,exist_ok=True)
rng=random.Random(88)
specs=[
 ('ivory-frigate','Ivory Frigate',28,6.9,3.0,[(-7.4,13.3),(0,16.9),(7.1,12.9)],8),
 ('black-cutter','Black Cutter',13,3.45,1.25,[(.15,9.1)],3),
 ('black-brig','Black Brig',21,5.55,2.15,[(-4.6,12.3),(3.2,14.2)],6),
 ('black-galleon','Black Galleon',31,8.1,3.75,[(-8.2,15.3),(0,19.4),(8.1,15.3)],10)
]
def mat(name,rgb,rough=.76,metal=0):
    m=bpy.data.materials.new(name);m.diffuse_color=(*rgb,1);m.use_nodes=True
    m.node_tree.nodes.clear()
    p=m.node_tree.nodes.new('ShaderNodeBsdfPrincipled')
    output=m.node_tree.nodes.new('ShaderNodeOutputMaterial');m.node_tree.links.new(p.outputs['BSDF'],output.inputs['Surface'])
    p.inputs['Base Color'].default_value=(*rgb,1);p.inputs['Roughness'].default_value=rough;p.inputs['Metallic'].default_value=metal
    return m

def mesh(name,v,f,materials,parent=None,idx=None,smooth=False):
    m=bpy.data.meshes.new(name);m.from_pydata(v,[],f);m.update()
    o=bpy.data.objects.new(name,m);sc.collection.objects.link(o);o.parent=parent
    for ma in materials:m.materials.append(ma)
    for i,p in enumerate(m.polygons):
        p.use_smooth=smooth
        if idx is not None:p.material_index=idx[i]
    return o
def empty(name,parent=None,at=(0,0,0)):
    o=bpy.data.objects.new(name,None);sc.collection.objects.link(o);o.parent=parent;o.location=at;return o

class Batch:
    def __init__(self,material):self.v=[];self.f=[];self.material=material
    def rod(self,a,b,r,rb=None,n=7):
        a,b=Vector(a),Vector(b);d=b-a
        if d.length<.001:return
        d.normalize();u=d.cross(Vector((0,0,1)) if abs(d.z)<.9 else Vector((1,0,0))).normalized();w=d.cross(u)
        k=len(self.v)
        for p,s in ((a,r),(b,rb if rb is not None else r)):
            self.v.extend(tuple(p+s*(cos(t*2*pi/n)*u+sin(t*2*pi/n)*w)) for t in range(n))
        self.f.extend((k+i,k+(i+1)%n,k+n+(i+1)%n,k+n+i) for i in range(n))
        self.f.extend((tuple(k+i for i in reversed(range(n))),tuple(k+n+i for i in range(n))))
    def box(self,x,y,z,a,b,c):
        k=len(self.v);self.v.extend((x+dx*a/2,y+dy*b/2,z+dz*c/2) for dx,dy,dz in [(-1,-1,-1),(1,-1,-1),(1,1,-1),(-1,1,-1),(-1,-1,1),(1,-1,1),(1,1,1),(-1,1,1)])
        self.f.extend(tuple(k+i for i in face) for face in [(3,2,1,0),(4,5,6,7),(0,1,5,4),(1,2,6,5),(2,3,7,6),(3,0,4,7)])
    def make(self,name,root):return mesh(name,self.v,self.f,[self.material],root) if self.f else None

def create(spec):
    global sc
    slug,label,L,B,H,masts,ports=spec;player=slug=='ivory-frigate';galleon=slug=='black-galleon'
    sc=bpy.data.scenes.new(label);bpy.context.window.scene=sc
    sc.render.fps=24;sc.frame_start=1;sc.frame_end=73
    for name,f in [('Hoisted',1),('Lowered',37),('Furled',73)]:sc.timeline_markers.new(name,frame=f)
    sc.world=bpy.data.worlds.new(label+' World');sc.world.color=(.22,.22,.22)
    root=empty(slug);root['ship_class']=slug;root['sail_poses']='1=hoisted,37=lowered,73=furled'
    oak=mat('Oiled timber',(.16,.072,.033));spar=mat('Spar varnish',(.215,.099,.039),.51)
    rope=mat('Standing rigging',(.095,.069,.046));brass=mat('Weathered brass',(.48,.27,.073),.38,.63)
    iron=mat('Blackened trim',(.025,.030,.033),.51,.22)
    glass=mat('Stern glazing',(.027,.095,.112),.28,.24)
    stripe=mat('Ivory painted planks' if player else 'Oxide stripe',(.71,.65,.49) if player else (.145,.039,.031),.66)
    base=(.48,.43,.33) if player else (.067,.057,.052)
    boards=[mat('Hull timber %02d'%i,tuple(c*(.70+i*.105) for c in base)) for i in range(6)]
    decks=[mat('Deck plank %02d'%i,(.23+i*.024,.116+i*.018,.055+i*.011)) for i in range(5)]
    clothbase=(.79,.75,.65) if player else (.025,.027,.033)
    canvas=[mat('Ivory linen %02d'%i if player else 'Black linen %02d'%i,tuple(x*(.86+i*.065) for x in clothbase),.95) for i in range(5)]
    flagInk=mat('Pennant ivory graphic',(.81,.77,.67))
    def width(t):
        return B*.5*(max(.018,1.0-abs(t)**2.35)**(.62 if t>0 else .29))*(1-.17*max(0,t))
    def rail(t):return H*(.69+.28*max(0,t)**3+(.55 if galleon else .36)*max(0,-t)**3)
    N,K=62,16
    vs=[]
    for j in range(K+1):
        h=j/K
        for i in range(N+1):
            t=-.985+1.97*i/N
            for side in (-1,1):
                x=side*width(t)*(.083+.92*sin(h*pi*.57)**.66)*(1-.07*h*h)
                z=rail(t)+(-H*.64-rail(t))*(1-h)+.23*H*abs(t)**3*(1-h)
                vs.append((x,t*L/2,z))
    fs=[];ids=[]
    for j in range(K):
        for i in range(N):
            for side in (0,1):
                k=2*(j*(N+1)+i)+side;q=k+2*(N+1)
                fs.append((k,q,q+2,k+2) if side==0 else (k,k+2,q+2,q))
                ids.append(6 if j in (10,11) and ports>=6 else ((j+i//7)%6))
        for i in (0,N):
            k=2*(j*(N+1)+i);q=k+2*(N+1)
            fs.append((k,k+1,q+1,q));ids.append(0)
    for i in range(N):fs.append((i*2,i*2+2,i*2+3,i*2+1));ids.append(0)
    mesh('Hull planking',vs,fs,boards+[stripe],root,ids,smooth=True)
    wood,metal,decor,rig,ladders,window=(Batch(oak),Batch(iron),Batch(brass),Batch(rope),Batch(rope),Batch(glass))
    def side_pos(t):return width(t)*(.083+.92*sin(pi*.57)**.66)*.93
    for side in [-1,1]:
        for height,ma,r in [(1.0,wood,.070),(.94,decor,.038),(.65,wood,.080),(.595,decor,.030),(.24,wood,.069)]:
            def pt(t):
                x=width(t)*(.083+.92*sin(height*pi*.57)**.66)*(1-.07*height*height)
                z=rail(t)+(-H*.64-rail(t))*(1-height)+.23*H*abs(t)**3*(1-height)
                return side*x,t*L/2,z
            for i in range(N):ma.rod(pt(-.985+i*1.97/N),pt(-.985+(i+1)*1.97/N),r)
        for i in range(ports):
            t=-.73+1.39*(i+.5)/ports;x=side*side_pos(t)*1.018;y=t*L/2;z=rail(t)-H*.325
            size=.50 if L>25 else .40
            metal.box(x,y,z,.10,size,size*.84)
            for k in (-1,1):decor.box(x+side*.053,y+k*size*.49,z,.032,.055,size)
            wood.box(x,y,z+size*.50,.13,size*1.23,.075)
            empty(('Port' if side<0 else 'Starboard')+'_FX_%02d'%(i+1),root,(x+side*.16,y,z))
    dv=[];df=[];di=[]
    spans=round(L/.34);across=round(B/.34)
    for j in range(spans):
        y1=-L*.49+L*.98*j/spans;y2=y1+L*.98/spans-.018
        t1=y1/(L*.5);t2=y2/(L*.5)
        for i in range(across):
            u=-1+2*i/across;v=u+2/across-.012
            edges=[(u,t1,y1),(v,t1,y1),(v,t2,y2),(u,t2,y2)]
            k=len(dv);dv.extend((a*side_pos(t)*.99,y,rail(t)-.038) for a,t,y in edges);df.append((k,k+1,k+2,k+3));di.append(rng.randrange(5))
    mesh('Deck planks',dv,df,decks,root,di)
    # Galleries and gold window frames emphasize the two different three-masted silhouettes.
    if ports>3:
        rows=2 if galleon else 1
        for j in range(rows):
            z=rail(-.94)-H*.19-j*.39
            for i in range(5 if galleon else 3):
                x=(i- (2 if galleon else 1))*.46
                decor.box(x,-L*.488,z,.41,.113,.37);window.box(x,-L*.498,z,.31,.060,.25)
        for side in [-1,1]:
            for i in range(7):
                t=-.985+.033*i;z=rail(t)-.24+.052*sin(i*.72)
                x=side*(side_pos(t)+.036);decor.box(x,t*L/2,z,.07,.17,.095)
        for i in range(5):
            wood.box((i-2)*.22,-L*.23,rail(-.46)+.12,.19,.84,.19)
    bow=(0,L*.69,H*.99);wood.rod((0,L*.37,H*.76),bow,.155 if L>20 else .102,.062)
    rig.rod((0,L*.473,H*.30),bow,.019);rig.rod((B*.22,L*.40,H*.77),bow,.014);rig.rod((-B*.22,L*.40,H*.77),bow,.014)
    for y in (-L*.17,L*.16):
        z=rail(2*y/L);wood.box(0,y,z+.14,B*.27,L*.071,.28)
        for x in (-B*.12,0,B*.12):metal.box(x,y,z+.286,.05,L*.078,.026)
    def sail(name,corner,root,belly,kind='square'):
        # corner(u,v) describes the sail between its luff/yard and foot.
        verts=[];down=[];furled=[];faces=[];mi=[]
        us,vs=28,18
        for j in range(vs+1):
            v=j/vs
            for i in range(us+1):
                u=i/us;p=Vector(corner(u,v));top=Vector(corner(u,0));bottom=Vector(corner(u,1))
                puff=(sin(pi*u)**.58)*(sin(pi*v)**.75)
                ripple=sin(u*8*pi+v*2.3)*puff;phase=u*39+v*11
                axis=1 if kind=='square' else 0
                p[axis]+=belly*(.87*puff+.061*ripple)
                if kind=='jib':
                    tack=Vector(corner(1,0))
                    d=tack.lerp(top,.39).lerp(tack.lerp(bottom,.30),v)
                    d.x+=.17*belly*sin(phase)*sin(pi*v)*(1-u)
                    top=tack.lerp(top,.32)
                else:
                    # The head stays on the yard while the clews come up in loose folds.
                    d=top.lerp(bottom,v*(.25+.17*sin(pi*u)))
                    d[axis]+=v*belly*(.16+.17*sin(phase)+.09*cos(18*u-15*v))
                f=top.copy();f[axis]+=(belly*.13+.041)*sin(phase);f.z-=(.15+belly*.13)*v+.038*cos(phase)
                verts.append(p);down.append(d);furled.append(f)
        for j in range(vs):
            for i in range(us):
                k=j*(us+1)+i;faces.append((k,k+1,k+us+2,k+us+1));mi.append(0 if i in (0,us-1) or j==vs-1 else (i//4)%4+1)
        o=mesh(name,verts,faces,canvas,root,mi,smooth=True)
        o.shape_key_add(name='Hoisted',from_mix=False)
        for key,coords in [('Lowered',down),('Furled',furled)]:
            shape=o.shape_key_add(name=key,from_mix=False)
            for i,p in enumerate(coords):shape.data[i].co=p
            for frame,state in [(1,''),(37,'Lowered'),(73,'Furled')]:
                shape.value=float(state==key);shape.keyframe_insert('value',frame=frame)
        return o
    for i,(y,h) in enumerate(masts):
        deck=rail(y/(L*.5));mast=empty('Mast_%02d'%(i+1),root,(0,y,deck))
        woodmast=Batch(spar);mastiron=Batch(iron);mastdecor=Batch(brass);mr=Batch(rope)
        woodmast.rod((0,0,-.12),(0,0,h),.19*(B/6)**.6,.053,12)
        for z in (h*.42,h*.67,h*.84):
            mastiron.rod((0,0,z),(0,0,z+.068),.17-.08*z/h,n=10)
        mastdecor.rod((0,0,h),(0,0,h+.108),.087,.054,n=10)
        if L>15:
            for z in (h*.45,h*.73):woodmast.rod((0,0,z),(0,0,z+.15),.43,.47,14)
        for side in [-1,1]:
            for step in range(5):
                a=(side*side_pos(y/(L*.5))*.92,(step-2)*.37,.16)
                b=(side*.08,0,h*.70)
                mr.rod(a,b,.015,n=4)
            for k in range(16):
                v=k/20
                mr.rod((side*(side_pos(y/(L*.5))*.92*(1-v)+.08*v),-.74*(1-v),.16+(h*.70-.16)*v),
                       (side*(side_pos(y/(L*.5))*.92*(1-v)+.08*v),.74*(1-v),.16+(h*.70-.16)*v),.011,n=4)
        if L>15:
            levels=[(.87,.14,.63),(.67,.205,.86),(.43,.218,1.03)] if L>24 else [(.86,.18,.69),(.62,.25,1.05)]
            for k,(rel,drop,mul) in enumerate(levels):
                sailWidth=B*mul*(.90 if i==0 else 1);z=h*rel;fall=h*drop
                woodmast.rod((-sailWidth*.54,0,z),(sailWidth*.54,0,z),.084,.075,n=9)
                for side in [-1,1]:mr.rod((side*sailWidth*.54,0,z),(0,0,z+h*.12),.014,n=4)
                def square(u,v):
                    return ((u-.5)*sailWidth*(.94+.17*v),.042+(.12+v*.25)*(u-.5),z-v*fall+.18*sin(pi*u)*v)
                sail('Sail_%02d_square_%02d'%(i+1,k+1),square,mast,sailWidth*.13)
        else:
            a=(0,-L*.38,h*1.02);b=(0,L*.15,h*.54)
            lug=empty('Lug_yard_and_sail',mast)
            lugwood=Batch(spar);lugwood.rod(a,b,.082,.063,n=9);lugwood.make('Lug yard',lug)
            for frame,offset in [(1,0),(37,-h*.34),(73,-h*.34)]:
                lug.location.z=offset;lug.keyframe_insert('location',frame=frame)
            def lateen(u,v):return (0,(1-u)*(a[1]+v*L*.16)+u*(b[1]+v*L*.10),(1-u)*(a[2]-v*h*.66)+u*(b[2]-v*h*.46))
            sail('Sail_cutter_lug',lateen,lug,B*.33,'foreaft')
        woodmast.make('Mast timber and yards',mast);mastiron.make('Mast collars',mast);mastdecor.make('Mast crown',mast);mr.make('Shrouds and ratlines',mast)
        rig.rod((0,y,deck+h*.86),(0,masts[i+1][0],rail(2*masts[i+1][0]/L)+masts[i+1][1]*.67) if i+1<len(masts) else bow,.025,n=5)
    front_y,front_h=masts[-1]
    for k in range(2 if L>15 else 1):
        upper=Vector((0,front_y,rail(front_y/(L*.5))+front_h*(.80+.12*k)))
        tip=Vector((0,L*(.570+.084*k),H*(.89+.09*k)))
        inner=Vector(((-1)**k*.21,front_y+L*.028,rail(front_y/(L*.5))+front_h*(.175+.08*k)))
        rig.rod(upper,tip,.019,n=5)
        def jib(u,v):return upper.lerp(tip,u).lerp(inner,v*(1-u)*.999)
        sail('Sail_jib_%02d'%(k+1),jib,root,.63 if L>15 else .42,'jib')
    # Black pennants use modeled skull-and-crossbones so the emblem travels with the cloth.
    if not player:
        y,h=masts[len(masts)//2];z=rail(y/(L*.5))+h-1.16
        length=B*.53;height=length*.51
        def pennant(u,v,s=0):return (sin(u*7.5)*.16+s,y-u*length,z+(v-.5)*height*(1-u*.23)-.12*u)
        grid=[pennant(i/21,j/8) for j in range(9) for i in range(22)]
        mesh('Black pirate ensign',grid,[(k,k+1,k+23,k+22) for j in range(8) for i in range(21) for k in [j*22+i]],[canvas[1]],root,smooth=True)
        for side in [-1,1]:
            fv=[];ff=[]
            def poly(points):
                k=len(fv);fv.extend(pennant(u,v,side*.012) for u,v in points);ff.append(tuple(range(k,len(fv))))
            def ellipse(u,v,ru,rv):
                poly([(u+cos(i*pi/8)*ru,v+sin(i*pi/8)*rv) for i in range(16)])
            # Draw bones first, skull above them, then eye sockets as separate dark polygons.
            poly([(.26,.28),(.285,.215),(.71,.48),(.69,.54)])
            poly([(.30,.53),(.273,.47),(.69,.22),(.718,.27)])
            ellipse(.49,.66,.125,.183);poly([(.418,.55),(.561,.55),(.55,.453),(.426,.453)])
            mesh('Skull and crossbones',fv,ff,[flagInk],root)
            fv=[];ff=[];ellipse(.444,.663,.033,.043);ellipse(.536,.663,.033,.043);poly([(.490,.615),(.466,.553),(.516,.553)])
            fv=[(x+side*.006,yy,zz) for x,yy,zz in fv];mesh('Ensign eye sockets',fv,ff,[canvas[1]],root)
    for batch,name in [(wood,'Rails and timber'),(metal,'Recessed gunports'),(decor,'Waist and gallery trim'),(rig,'Stays and bowsprit lines'),(window,'Stern windows')]:batch.make(name,root)

    # Decorative deck props and posed crew, grouped separately for the game renderer.
    deck_guns=empty('Deck_Guns',root)
    crew_group=empty('Deck_Crew',root)
    cast=mat('Deck props | gunmetal',(.051,.061,.068),.47,.58)
    shadow=mat('Deck props | dark caps',(.008,.010,.013),.87)
    coat=mat('Deck crew | uniform',(.075,.124,.184) if player else (.121,.081,.063),.91)
    shirt=mat('Deck crew | linen',(.51,.47,.35) if player else (.29,.25,.19),.93)
    skin=mat('Deck crew | skin',(.41,.226,.141),.92)
    trousers=mat('Deck crew | breeches',(.069,.067,.062),.9)
    guns,carriage,hubs,ends=Batch(cast),Batch(oak),Batch(brass),Batch(shadow)
    uniforms,shirts,faces,boots=Batch(coat),Batch(shirt),Batch(skin),Batch(trousers)
    stations=([-.25,.235] if L<15 else [-.37,-.115,.09,.37] if L<24 else [-.39,-.326,-.095,.10,.345,.405])
    prop_scale=.70 if L<15 else .87 if L<24 else 1
    for side in [-1,1]:
        for i,t in enumerate(stations):
            y=t*L;ta=2*t;z=rail(ta)-.035
            rail_x=side_pos(ta);outer=rail_x-.13
            inner=outer-.96*prop_scale
            cx=side*(inner+.36*prop_scale)
            s=prop_scale
            carriage.box(cx,y,z+.14*s,.70*s,.49*s,.21*s)
            for leg in (-1,1):
                carriage.box(cx,y+leg*.19*s,z+.25*s,.53*s,.076*s,.26*s)
                for travel in (-1,1):
                    wheel_x=cx+travel*.225*s;wheel_y=y+leg*.28*s
                    carriage.rod((wheel_x,wheel_y-.05*s,z+.115*s),(wheel_x,wheel_y+.05*s,z+.115*s),.124*s,n=10)
                    hubs.rod((wheel_x,wheel_y-.062*s,z+.115*s),(wheel_x,wheel_y+.062*s,z+.115*s),.040*s,n=7)
            # Short silhouettes and end discs read clearly from the raised chase camera.
            guns.rod((side*inner,y,z+.42*s),(side*outer,y,z+.50*s),.129*s,.077*s,n=12)
            guns.rod((side*(outer-.13*s),y,z+.49*s),(side*(outer-.025),y,z+.50*s),.095*s,.091*s,n=12)
            ends.rod((side*(outer-.031),y,z+.50*s),(side*(outer-.021),y,z+.501*s),.054*s,n=10)
            # One crew member inboard and two staggered along the carriage.
            for crew_index,(longitudinal,across,lean) in enumerate([
                (0,-.46,True),(-.53,.13,False),(.52,.15,False)
            ]):
                cy=y+longitudinal
                space=side_pos(2*cy/L)
                x=side*max(.40,min(space-.33,inner+across*s))
                deck_z=rail(2*cy/L)-.035
                w=.75 if L<15 else .88 if crew_index==1 else .93
                def person(dx,dy,dz):return (x+side*dx*w,cy+dy*w,deck_z+dz*w)
                hip=person(0,0,.83)
                shoulder=person(.21 if lean else .05,0,1.23)
                head=person(.31 if lean else .09,0,1.44)
                uniforms.rod(hip,shoulder,.205,.238,n=9)
                for arm in [-1,1]:
                    foot_y=arm*.16
                    boots.rod(person(0,foot_y*.62,.88),person(-.06+arm*.04,foot_y,.15),.089,.066,n=7)
                    boots.box(*person(.035,foot_y,.072),.24*w,.135*w,.13*w)
                    arm_start=person(.20 if lean else .05,arm*.185,1.21)
                    elbow=person(.37 if lean else .17,arm*.27,.97)
                    hand=person(.57 if lean else .27,arm*.16,.68 if lean else .89)
                    shirts.rod(arm_start,elbow,.086,.074,n=7)
                    shirts.rod(elbow,hand,.073,.057,n=7)
                    faces.rod(hand,Vector(hand)+Vector((side*.078,0,0)),.061,.048,n=7)
                faces.rod(person(.23 if lean else .08,0,1.31),head,.090,.128,n=9)
                faces.rod(head,Vector(head)+Vector((0,0,.10*w)),.128,.106,n=9)
                hats_z=1.54
                uniforms.rod(person(.30 if lean else .09,0,hats_z),person(.30 if lean else .09,0,hats_z+.04),.174,.172,n=10)
                uniforms.rod(person(.30 if lean else .09,0,hats_z+.02),person(.30 if lean else .09,0,hats_z+.12),.124,.096,n=10)
    for batch,name in [(guns,'Decorative deck gun barrels'),(carriage,'Deck gun carriages'),(hubs,'Carriage hubs'),(ends,'Gun end discs')]:batch.make(name,deck_guns)
    for batch,name in [(uniforms,'Crew coats and hats'),(shirts,'Crew sleeves'),(faces,'Crew faces and hands'),(boots,'Crew trousers and boots')]:batch.make(name,crew_group)

    # The gun deck uses planked bulwarks with actual gaps for the upper gunports.
    wall_wood=mat('Upper bulwark | painted timber',(.53,.47,.35) if player else (.080,.056,.047),.76)
    wall_course=mat('Upper bulwark | lower plank',(.42,.35,.24) if player else (.056,.041,.033),.82)
    walls_v=[];walls_f=[];walls_materials=[]
    height=.76*prop_scale
    opening=.52*prop_scale
    sill=.24*prop_scale
    lintel=.64*prop_scale
    low,high=-.491*L,.491*L
    def wall_x(y):return side_pos(2*y/L)
    def wall_z(y):return rail(2*y/L)-.045
    def panel(side,y0,y1,z0,z1,mat_index):
        thickness=.105*prop_scale
        k=len(walls_v)
        for y in (y0,y1):
            base=wall_z(y);edge=wall_x(y)
            walls_v.extend((side*x,y,base+z) for x,z in [
                (edge-thickness,z0),(edge,z0),(edge,z1),(edge-thickness,z1)])
        faces=[(0,3,2,1),(4,5,6,7),(0,1,5,4),(1,2,6,5),(2,3,7,6),(3,0,4,7)]
        for face in faces:
            walls_f.append(tuple(k+i for i in (face if side<0 else reversed(face))))
            walls_materials.append(mat_index)
    for side in (-1,1):
        cursor=low
        for t in stations:
            y=t*L;left=y-opening*.5;right=y+opening*.5
            for start,end,port in ((cursor,left,False),(left,right,True)):
                cuts=max(1,math.ceil((end-start)/.47))
                for k in range(cuts):
                    a=start+(end-start)*k/cuts;b=start+(end-start)*(k+1)/cuts
                    panel(side,a,b,0,sill,1)
                    if not port:panel(side,a,b,sill,lintel,0)
                    panel(side,a,b,lintel,height,0)
            for edge in (left,right):
                decor.rod((side*(wall_x(edge)+.012),edge,wall_z(edge)+sill),
                          (side*(wall_x(edge)+.012),edge,wall_z(edge)+lintel),.019*prop_scale,n=5)
            cursor=right
        for k in range(6):
            a=cursor+(high-cursor)*k/6;b=cursor+(high-cursor)*(k+1)/6
            panel(side,a,b,0,sill,1);panel(side,a,b,sill,height,0)
        for k in range(70):
            a=low+(high-low)*k/70;b=low+(high-low)*(k+1)/70
            wood.rod((side*(wall_x(a)-.037),a,wall_z(a)+height),(side*(wall_x(b)-.037),b,wall_z(b)+height),.049*prop_scale,n=6)
        for end in (low,high):
            wood.rod((0,end,wall_z(end)+height),(side*wall_x(end),end,wall_z(end)+height),.054*prop_scale)
    mesh('Solid upper bulwarks and open gunports',walls_v,walls_f,[wall_wood,wall_course],root,walls_materials)

    root['deck_gun_count']=2*len(stations)
    root['deck_crew_count']=6*len(stations)

    sc.frame_set(1)
    return sc

starter=bpy.context.window.scene
generated=[]
for spec in specs:
    scene=create(spec);generated.append(scene)
    slug=spec[0]
    bpy.ops.export_scene.gltf(filepath=str(ASSETS/(slug+'.glb')),export_format='GLB',export_animations=True,
                             use_active_scene=True,export_animation_mode='SCENE',export_anim_scene_split_object=False,export_force_sampling=True,export_extras=True)
bpy.context.window.scene=generated[0]
if starter.name=='Scene' and all(o.name in ('Cube','Camera','Light') for o in starter.objects): bpy.data.scenes.remove(starter)
for screen in bpy.data.screens:
    for area in screen.areas:
        if area.type=='VIEW_3D':
            region=area.spaces.active.region_3d;region.view_distance=42;region.view_location=(0,0,8)
            region.view_rotation=Vector((1,-.55,.30)).to_track_quat('Z','Y')
# Save a distinct project, with all four named scenes and their editable shape keys.
bpy.ops.wm.save_as_mainfile(filepath=str(OUT/'Sailing Fleet.blend'))
