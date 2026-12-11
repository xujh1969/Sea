const prizes=[
  {id:'none',name:'没中奖',icon:'M7 7l10 10M17 7 7 17'},
  {id:'guard20',name:'防御力 +20%',guard:.2,icon:'M12 3 5 6v6c0 4 4 7 7 9 3-2 7-5 7-9V6zM12 8v7m-3-3h6'},
  {id:'guard50',name:'防御力 +50%',guard:.5,icon:'M12 2 4 5v7c0 5 4 8 8 10 4-2 8-5 8-10V5zM8 12l3 3 5-6'},
  {id:'power20',name:'攻击力 +20%',power:.2,icon:'M14 3h5v5m0-5L8 14m-3-2 7 7m-5-3-4 4'},
  {id:'power50',name:'攻击力 +50%',power:.5,icon:'M14 3h5v5m0-5L8 14m-3-2 7 7m-5-3-4 4M5 6h4M7 4v4'},
  {id:'machinegun',name:'机枪',weapon:true,icon:'M3 8h17v3H3zm7 3-2 8m7-8 2 8M3 7v5m4 1h10'},
  {id:'deckgun',name:'舰炮',weapon:true,icon:'M3 8l17-4 1 5-14 4M4 14h12l3 5H4z'},
  {id:'torpedo',name:'鱼雷',weapon:true,icon:'M5 17 17 5q4-1 3 3L8 20zM8 14l-4-1 2 5m4-1 1 4 4-7'},
  {id:'missile',name:'导弹',weapon:true,icon:'M12 2c3 3 4 6 4 10l-4 4-4-4c0-4 1-7 4-10ZM8 10l-3 6 5-2m6-4 3 6-5-2m-3 4-1 4m3-4 1 4'}
];

export function rewardDialog(onClaim){
  const dialog=document.querySelector('#battle-prize');
  const grid=dialog.querySelector('.prize-grid'),button=dialog.querySelector('[data-prize-draw]');
  const result=dialog.querySelector('[data-prize-result]');
  let picked=-1,choiceArmed=false;
  const cells=prizes.map((prize,i)=>{
    const cell=document.createElement('li');
    const tile=document.createElement('button');
    tile.type='button';tile.dataset.prize=prize.id;
    const icon=document.createElementNS('http://www.w3.org/2000/svg','svg');
    icon.setAttribute('viewBox','0 0 24 24');icon.setAttribute('aria-hidden','true');
    const path=document.createElementNS(icon.namespaceURI,'path');
    path.setAttribute('d',prize.icon);icon.append(path);
    tile.append(icon,prize.name);cell.append(tile);grid.append(cell);
    tile.addEventListener('click',()=>{
      if(picked>=0)return;
      if(i===0)choiceArmed=true;
      else if(choiceArmed)select(i);
    });
    return cell;
  });
  function select(index){
    picked=index;choiceArmed=false;
    cells[picked].classList.add('selected');
    result.textContent=prizes[picked].name;
    button.textContent='领取并返回基地';
    button.focus();
  }
  dialog.addEventListener('cancel',event=>event.preventDefault());
  button.onclick=()=>{
    if(picked>=0){
      const prize=prizes[picked];
      dialog.close();onClaim(prize);
      return;
    }
    select(Math.floor(Math.random()*prizes.length));
  };
  return function open(level,last){
    if(dialog.open)return;
    picked=-1;choiceArmed=false;
    cells.forEach(cell=>cell.classList.remove('selected'));
    dialog.querySelector('h2').textContent='第 '+level+' 关胜利';
    result.textContent=last?'奖励仅在下一轮战役第一关生效':'奖励仅在下一关生效';
    button.textContent='抽取奖励';
    dialog.showModal();
    button.focus();
  };
}
