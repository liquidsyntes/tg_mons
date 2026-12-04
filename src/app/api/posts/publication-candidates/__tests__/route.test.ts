import {beforeEach,it,expect,vi} from 'vitest';
import {NextRequest} from 'next/server';
const mocks=vi.hoisted(()=>({auth:vi.fn(),channel:vi.fn(),posts:vi.fn(),resolveRequestNiche:vi.fn()}));
vi.mock('@/lib/auth',()=>({verifyBearerToken:mocks.auth}));
vi.mock('@/lib/user-niches',()=>({resolveRequestNiche:mocks.resolveRequestNiche}));
vi.mock('@/lib/prisma',()=>({prisma:{userChannel:{findFirst:mocks.channel},post:{findMany:mocks.posts}}}));
import {GET} from '../route';
beforeEach(()=>{
 vi.clearAllMocks();
 mocks.resolveRequestNiche.mockResolvedValue({userId:3,nicheId:2,niche:{id:2}});
});
it('requires a personal account and validates pagination',async()=>{
 mocks.auth.mockResolvedValue({authorized:true,userId:null,role:'ADMIN'});
 expect((await GET(new NextRequest('http://localhost/api/posts/publication-candidates'))).status).toBe(403);
 mocks.auth.mockResolvedValue({authorized:true,userId:3,role:'USER'});
 expect((await GET(new NextRequest('http://localhost/api/posts/publication-candidates?page=-1'))).status).toBe(400);
});
it('limits candidates to the active own channel in current niche and excludes deleted posts',async()=>{
 mocks.auth.mockResolvedValue({authorized:true,userId:3,role:'USER'});mocks.channel.mockResolvedValue({channelId:8});mocks.posts.mockResolvedValue([]);
 expect((await GET(new NextRequest('http://localhost/api/posts/publication-candidates'))).status).toBe(200);
 expect(mocks.channel).toHaveBeenCalledWith(expect.objectContaining({where:{userId:3,nicheId:2,isMine:true,isActive:true,channel:{isActive:true}}}));
 expect(mocks.posts).toHaveBeenCalledWith(expect.objectContaining({where:{channelId:8,deletedAt:null},take:21}));

 mocks.resolveRequestNiche.mockResolvedValueOnce({userId:3,nicheId:null,niche:null});
 const empty=await (await GET(new NextRequest('http://localhost/api/posts/publication-candidates'))).json();
 expect(empty).toEqual({posts:[],hasMore:false,noMyChannel:true});
});
